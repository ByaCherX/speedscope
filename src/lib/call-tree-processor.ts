import {CallTreeNode, Frame, Profile} from './profile'
import {ProfileSearchResults} from './profile-search'

export type HeatLevel = 'high' | 'medium' | 'low' | 'muted'

export function getHeatLevel(proportion: number): HeatLevel {
  if (proportion >= 0.6) return 'high'
  if (proportion >= 0.2) return 'medium'
  if (proportion >= 0.05) return 'low'
  return 'muted'
}

const LIBRARY_FILE_PATTERNS = [
  'site-packages',
  'dist-packages',
  '/lib/python',
  '\\lib\\python',
  '/python3.',
  '\\lib\\',
  'node_modules',
  'node:internal/',
  'internal/',
  '/usr/lib/',
  '/usr/include/',
  '/system/library/',
  'chrome-extension://',
  '<frozen ',
  '<built-in',
  '<string>',
  '/vendor/',
  'gems/',
]

const LIBRARY_NAME_PREFIXES = [
  '<built-in',
  '<frozen ',
  '(native)',
  '(anonymous)',
  'runtime.',
  'java.',
  'javax.',
  'sun.',
  'jdk.',
  'std::',
]

const LIBRARY_EXACT_NAMES = new Set(['[unknown]', '(idle)', '(garbage collector)'])

export function isLibraryFrame(frame: Frame): boolean {
  const file = frame.file?.toLowerCase()
  if (file) {
    for (const pattern of LIBRARY_FILE_PATTERNS) {
      if (file.includes(pattern)) {
        return true
      }
    }
  }

  const name = frame.name.toLowerCase()
  for (const prefix of LIBRARY_NAME_PREFIXES) {
    if (name.startsWith(prefix)) {
      return true
    }
  }
  if (!file && LIBRARY_EXACT_NAMES.has(name)) {
    return true
  }

  return false
}

export interface ProfileSummary {
  totalWeight: number
  nonIdleWeight: number
  idleWeight: number
  sampleCount: number
  uniqueFrameCount: number
  maxDepth: number
}

export function computeProfileSummary(profile: Profile): ProfileSummary {
  const totalWeight = profile.getTotalWeight()
  const nonIdleWeight = profile.getTotalNonIdleWeight()
  const idleWeight = Math.max(0, totalWeight - nonIdleWeight)
  const sampleCount = profile.getSampleCount()

  let uniqueFrameCount = 0
  profile.forEachFrame(() => {
    uniqueFrameCount++
  })

  let maxDepth = 0
  function visit(node: CallTreeNode, depth: number) {
    if (depth > maxDepth) maxDepth = depth
    for (const child of node.children) {
      visit(child, depth + 1)
    }
  }
  for (const rootChild of profile.getGroupedCalltreeRoot().children) {
    visit(rootChild, 1)
  }

  return {
    totalWeight,
    nonIdleWeight,
    idleWeight,
    sampleCount,
    uniqueFrameCount,
    maxDepth,
  }
}

export interface ProcessedCallTreeNode {
  id: string
  node: CallTreeNode
  depth: number
  totalWeight: number
  selfWeight: number
  proportion: number
  selfProportion: number
  isLibrary: boolean
  heatLevel: HeatLevel
  visibleChildren: ProcessedCallTreeNode[]
  hiddenSmallChildren: ProcessedCallTreeNode[]
  hiddenSmallWeight: number
  hasSearchMatch: boolean
  descendantHasSearchMatch: boolean
}

export interface BuildCallTreeOptions {
  minProportion: number
  hideLibraryFrames: boolean
  searchResults: ProfileSearchResults | null
}

export interface BuiltCallTree {
  roots: ProcessedCallTreeNode[]
  hiddenRootSmall: ProcessedCallTreeNode[]
  hiddenRootSmallWeight: number
  totalVisibleCount: number
  hasAnyAppCode: boolean
}

export function buildCallTree(profile: Profile, options: BuildCallTreeOptions): BuiltCallTree {
  const {minProportion, searchResults} = options
  const nonIdle = profile.getTotalNonIdleWeight()
  const denominator = nonIdle > 0 ? nonIdle : profile.getTotalWeight() || 1

  let hasAnyAppCode = false
  profile.forEachFrame(f => {
    if (!hasAnyAppCode && !isLibraryFrame(f)) {
      hasAnyAppCode = true
    }
  })

  let totalVisibleCount = 0

  function buildNode(node: CallTreeNode, id: string, depth: number): ProcessedCallTreeNode {
    totalVisibleCount++
    const totalWeight = node.getTotalWeight()
    const selfWeight = node.getSelfWeight()
    const proportion = totalWeight / denominator
    const selfProportion = selfWeight / denominator
    const isLibrary = hasAnyAppCode ? isLibraryFrame(node.frame) : false
    const hasSearchMatch =
      searchResults != null && searchResults.getMatchForFrame(node.frame) != null

    const visibleChildren: ProcessedCallTreeNode[] = []
    const hiddenSmallChildren: ProcessedCallTreeNode[] = []
    let hiddenSmallWeight = 0
    let descendantHasSearchMatch = false

    node.children.forEach((child, idx) => {
      const processedChild = buildNode(child, `${id}/${idx}`, depth + 1)
      if (processedChild.hasSearchMatch || processedChild.descendantHasSearchMatch) {
        descendantHasSearchMatch = true
      }

      if (
        minProportion > 0 &&
        processedChild.proportion < minProportion &&
        !processedChild.hasSearchMatch &&
        !processedChild.descendantHasSearchMatch
      ) {
        hiddenSmallChildren.push(processedChild)
        hiddenSmallWeight += processedChild.totalWeight
      } else {
        visibleChildren.push(processedChild)
      }
    })

    return {
      id,
      node,
      depth,
      totalWeight,
      selfWeight,
      proportion,
      selfProportion,
      isLibrary,
      heatLevel: getHeatLevel(proportion),
      visibleChildren,
      hiddenSmallChildren,
      hiddenSmallWeight,
      hasSearchMatch,
      descendantHasSearchMatch,
    }
  }

  const root = profile.getGroupedCalltreeRoot()
  const roots: ProcessedCallTreeNode[] = []
  const hiddenRootSmall: ProcessedCallTreeNode[] = []
  let hiddenRootSmallWeight = 0

  root.children.forEach((child, idx) => {
    const processed = buildNode(child, `${idx}`, 0)
    if (
      minProportion > 0 &&
      processed.proportion < minProportion &&
      !processed.hasSearchMatch &&
      !processed.descendantHasSearchMatch
    ) {
      hiddenRootSmall.push(processed)
      hiddenRootSmallWeight += processed.totalWeight
    } else {
      roots.push(processed)
    }
  })

  return {
    roots,
    hiddenRootSmall,
    hiddenRootSmallWeight,
    totalVisibleCount,
    hasAnyAppCode,
  }
}

export function computeInitialExpandedIds(roots: ProcessedCallTreeNode[]): Set<string> {
  const expanded = new Set<string>()
  const MAX_INITIAL_EXPANDED = 200
  const MAX_DEPTH = 12
  const HOT_PROPORTION = 0.05

  function visit(item: ProcessedCallTreeNode) {
    if (expanded.size >= MAX_INITIAL_EXPANDED) return
    if (item.depth >= MAX_DEPTH) return
    if (item.visibleChildren.length === 0 && item.hiddenSmallChildren.length === 0) return

    if (item.proportion >= HOT_PROPORTION || item.depth === 0) {
      expanded.add(item.id)
      for (const child of item.visibleChildren) {
        visit(child)
      }
    }
  }

  for (const root of roots) {
    visit(root)
  }
  return expanded
}

export type VisibleCallTreeRow =
  | {
      kind: 'frame'
      key: string
      depth: number
      item: ProcessedCallTreeNode
      isExpanded: boolean
      hasExpandableContent: boolean
      isDimmed: boolean
    }
  | {
      kind: 'self'
      key: string
      depth: number
      parentItem: ProcessedCallTreeNode
      weight: number
      proportion: number
      heatLevel: HeatLevel
    }
  | {
      kind: 'hidden-small'
      key: string
      depth: number
      groupId: string
      count: number
      totalWeight: number
      proportion: number
      minProportion: number
      isExpanded: boolean
    }
  | {
      kind: 'hidden-library'
      key: string
      depth: number
      groupId: string
      count: number
      totalWeight: number
      proportion: number
      isExpanded: boolean
    }

export interface FlattenCallTreeOptions {
  expandedIds: Set<string>
  expandedHiddenGroupIds: Set<string>
  hideLibraryFrames: boolean
  minProportion: number
  searchResults: ProfileSearchResults | null
  denominator: number
}

function collectLibraryChain(
  start: ProcessedCallTreeNode,
  hasSearchActive: boolean,
): {chain: ProcessedCallTreeNode[]; exitChildren: ProcessedCallTreeNode[]} | null {
  if (
    !start.isLibrary ||
    start.hasSearchMatch ||
    start.descendantHasSearchMatch ||
    hasSearchActive
  ) {
    return null
  }
  const chain: ProcessedCallTreeNode[] = [start]
  let current = start

  while (
    current.visibleChildren.length === 1 &&
    current.hiddenSmallChildren.length === 0 &&
    current.visibleChildren[0].isLibrary &&
    !current.visibleChildren[0].hasSearchMatch
  ) {
    current = current.visibleChildren[0]
    chain.push(current)
  }

  // Only collapse a single-child chain when it leads into app code or has >= 2 library wrappers
  const leadsToAppCode =
    current.visibleChildren.length > 0 && current.visibleChildren.every(c => !c.isLibrary)
  if (chain.length >= 2 || leadsToAppCode) {
    return {
      chain,
      exitChildren: current.visibleChildren,
    }
  }
  return null
}

export function flattenVisibleRows(
  tree: BuiltCallTree,
  options: FlattenCallTreeOptions,
): VisibleCallTreeRow[] {
  const {
    expandedIds,
    expandedHiddenGroupIds,
    hideLibraryFrames,
    minProportion,
    searchResults,
    denominator,
  } = options
  const rows: VisibleCallTreeRow[] = []
  const hasSearchActive = searchResults != null

  function emitChildrenList(children: ProcessedCallTreeNode[], depth: number, parentKey: string) {
    if (!hideLibraryFrames || hasSearchActive) {
      for (const child of children) {
        emitNode(child, depth)
      }
      return
    }

    let i = 0
    while (i < children.length) {
      const child = children[i]

      // 1) Check if this library node starts a single-child library wrapper chain leading to app code
      const chainResult = collectLibraryChain(child, hasSearchActive)
      if (chainResult) {
        const groupId = `lib-chain:${child.id}`
        const isGroupExpanded = expandedHiddenGroupIds.has(groupId)
        rows.push({
          kind: 'hidden-library',
          key: groupId,
          depth,
          groupId,
          count: chainResult.chain.length,
          totalWeight: child.totalWeight,
          proportion: child.proportion,
          isExpanded: isGroupExpanded,
        })
        if (isGroupExpanded) {
          for (const libNode of chainResult.chain) {
            emitNode(libNode, depth, {
              skipChildren: libNode !== chainResult.chain[chainResult.chain.length - 1],
            })
          }
        } else {
          for (const exitChild of chainResult.exitChildren) {
            emitNode(exitChild, depth)
          }
        }
        i++
        continue
      }

      // 2) Group consecutive pure-library sibling subtrees (no app-code descendants)
      if (child.isLibrary && !child.hasSearchMatch && !child.descendantHasSearchMatch) {
        let j = i
        let groupWeight = 0
        const groupNodes: ProcessedCallTreeNode[] = []
        while (
          j < children.length &&
          children[j].isLibrary &&
          !children[j].hasSearchMatch &&
          !children[j].descendantHasSearchMatch &&
          !collectLibraryChain(children[j], hasSearchActive)
        ) {
          groupNodes.push(children[j])
          groupWeight += children[j].totalWeight
          j++
        }

        if (groupNodes.length >= 2 || (groupNodes.length === 1 && children.length > 1)) {
          const groupId = `lib-sib:${parentKey}:${groupNodes[0].id}`
          const isGroupExpanded = expandedHiddenGroupIds.has(groupId)
          rows.push({
            kind: 'hidden-library',
            key: groupId,
            depth,
            groupId,
            count: groupNodes.length,
            totalWeight: groupWeight,
            proportion: groupWeight / (denominator || 1),
            isExpanded: isGroupExpanded,
          })
          if (isGroupExpanded) {
            for (const gNode of groupNodes) {
              emitNode(gNode, depth)
            }
          }
          i = j
          continue
        }
      }

      emitNode(child, depth)
      i++
    }
  }

  function emitNode(item: ProcessedCallTreeNode, depth: number, opts?: {skipChildren?: boolean}) {
    const hasExpandableContent =
      item.visibleChildren.length > 0 || item.hiddenSmallChildren.length > 0
    const isExpanded =
      !opts?.skipChildren &&
      (expandedIds.has(item.id) || (hasSearchActive && item.descendantHasSearchMatch))

    rows.push({
      kind: 'frame',
      key: `frame:${item.id}`,
      depth,
      item,
      isExpanded,
      hasExpandableContent,
      isDimmed: item.isLibrary,
    })

    if (!isExpanded || opts?.skipChildren) {
      return
    }

    const selfThreshold = Math.min(minProportion, 0.005)
    if (
      item.selfWeight > 0 &&
      hasExpandableContent &&
      (item.selfProportion >= selfThreshold || item.hasSearchMatch)
    ) {
      rows.push({
        kind: 'self',
        key: `self:${item.id}`,
        depth: depth + 1,
        parentItem: item,
        weight: item.selfWeight,
        proportion: item.selfProportion,
        heatLevel: getHeatLevel(item.selfProportion),
      })
    }

    emitChildrenList(item.visibleChildren, depth + 1, item.id)

    if (item.hiddenSmallChildren.length > 0) {
      const groupId = `small:${item.id}`
      const isGroupExpanded = expandedHiddenGroupIds.has(groupId)
      rows.push({
        kind: 'hidden-small',
        key: groupId,
        depth: depth + 1,
        groupId,
        count: item.hiddenSmallChildren.length,
        totalWeight: item.hiddenSmallWeight,
        proportion: item.hiddenSmallWeight / (denominator || 1),
        minProportion,
        isExpanded: isGroupExpanded,
      })
      if (isGroupExpanded) {
        for (const smallChild of item.hiddenSmallChildren) {
          emitNode(smallChild, depth + 1)
        }
      }
    }
  }

  emitChildrenList(tree.roots, 0, 'root')

  if (tree.hiddenRootSmall.length > 0) {
    const groupId = 'small:root'
    const isGroupExpanded = expandedHiddenGroupIds.has(groupId)
    rows.push({
      kind: 'hidden-small',
      key: groupId,
      depth: 0,
      groupId,
      count: tree.hiddenRootSmall.length,
      totalWeight: tree.hiddenRootSmallWeight,
      proportion: tree.hiddenRootSmallWeight / (denominator || 1),
      minProportion,
      isExpanded: isGroupExpanded,
    })
    if (isGroupExpanded) {
      for (const smallRoot of tree.hiddenRootSmall) {
        emitNode(smallRoot, 0)
      }
    }
  }

  return rows
}
