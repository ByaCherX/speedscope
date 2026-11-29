import {
  buildCallTree,
  computeInitialExpandedIds,
  computeProfileSummary,
  flattenVisibleRows,
  getHeatLevel,
  isLibraryFrame,
} from './call-tree-processor'
import {Frame, FrameInfo, StackListProfileBuilder} from './profile'
import {ProfileSearchResults} from './profile-search'

function makeFrame(name: string, file?: string, line?: number): FrameInfo {
  return {
    key: `${file || ''}:${name}`,
    name,
    file,
    line,
  }
}

function buildTestProfile() {
  const builder = new StackListProfileBuilder()
  const main = makeFrame('main', '/app/src/main.py', 10)
  const fastHelper = makeFrame('fast_helper', '/app/src/utils.py', 4)
  const frameworkWrap = makeFrame('dispatch', '/venv/lib/python3.11/site-packages/flask/app.py', 99)
  const appHandler = makeFrame('handle_request', '/app/src/views.py', 22)
  const heavyWork = makeFrame('compute_matrix', '/app/src/compute.py', 55)

  // Total non-idle weight = 100
  builder.appendSampleWithWeight([main, frameworkWrap, appHandler, heavyWork], 70)
  builder.appendSampleWithWeight([main, frameworkWrap, appHandler], 15)
  builder.appendSampleWithWeight([main], 14.5)
  builder.appendSampleWithWeight([main, fastHelper], 0.5) // 0.5% -> hidden under 1% threshold
  return builder.build()
}

test('getHeatLevel classifies proportions accurately', () => {
  expect(getHeatLevel(0.85)).toBe('high')
  expect(getHeatLevel(0.6)).toBe('high')
  expect(getHeatLevel(0.35)).toBe('medium')
  expect(getHeatLevel(0.2)).toBe('medium')
  expect(getHeatLevel(0.1)).toBe('low')
  expect(getHeatLevel(0.05)).toBe('low')
  expect(getHeatLevel(0.01)).toBe('muted')
})

test('isLibraryFrame identifies library and native frames', () => {
  const dummyProfile = buildTestProfile()
  const frames: Frame[] = []
  dummyProfile.forEachFrame(f => frames.push(f))

  const byName = new Map(frames.map(f => [f.name, f]))
  expect(isLibraryFrame(byName.get('main')!)).toBe(false)
  expect(isLibraryFrame(byName.get('handle_request')!)).toBe(false)
  expect(isLibraryFrame(byName.get('dispatch')!)).toBe(true)
})

test('computeProfileSummary returns accurate counts and weights', () => {
  const profile = buildTestProfile()
  const summary = computeProfileSummary(profile)

  expect(summary.totalWeight).toBeCloseTo(100)
  expect(summary.nonIdleWeight).toBeCloseTo(100)
  expect(summary.idleWeight).toBeCloseTo(0)
  expect(summary.sampleCount).toBe(4)
  expect(summary.uniqueFrameCount).toBe(5)
  expect(summary.maxDepth).toBe(4)
})

test('buildCallTree groups below-threshold children and preserves search matches', () => {
  const profile = buildTestProfile()

  const tree = buildCallTree(profile, {
    minProportion: 0.01,
    hideLibraryFrames: false,
    searchResults: null,
  })

  expect(tree.hasAnyAppCode).toBe(true)
  expect(tree.roots.length).toBe(1)
  expect(tree.roots[0].visibleChildren.length).toBe(1)
  expect(tree.roots[0].hiddenSmallChildren.length).toBe(1)
  expect(tree.roots[0].hiddenSmallChildren[0].node.frame.name).toBe('fast_helper')
  expect(tree.roots[0].hiddenSmallWeight).toBeCloseTo(0.5)

  // Search match should rescue below-threshold node from hiddenSmallChildren
  const searchResults = new ProfileSearchResults(profile, 'fast_helper')
  const searchedTree = buildCallTree(profile, {
    minProportion: 0.01,
    hideLibraryFrames: false,
    searchResults,
  })
  expect(searchedTree.roots[0].hiddenSmallChildren.length).toBe(0)
  expect(searchedTree.roots[0].visibleChildren.some(c => c.node.frame.name === 'fast_helper')).toBe(
    true,
  )
})

test('flattenVisibleRows emits self rows, hidden-small pills, and collapses library chains', () => {
  const profile = buildTestProfile()
  const tree = buildCallTree(profile, {
    minProportion: 0.01,
    hideLibraryFrames: true,
    searchResults: null,
  })

  const expandedIds = computeInitialExpandedIds(tree.roots)
  expect(expandedIds.has(tree.roots[0].id)).toBe(true)

  const rows = flattenVisibleRows(tree, {
    expandedIds,
    expandedHiddenGroupIds: new Set(),
    hideLibraryFrames: true,
    minProportion: 0.01,
    searchResults: null,
    denominator: profile.getTotalNonIdleWeight(),
  })

  // main -> [self], hidden-library (dispatch), handle_request -> compute_matrix, hidden-small (fast_helper)
  expect(rows.some(r => r.kind === 'self' && r.parentItem.node.frame.name === 'main')).toBe(true)
  expect(rows.some(r => r.kind === 'hidden-library')).toBe(true)
  expect(rows.some(r => r.kind === 'hidden-small' && r.count === 1)).toBe(true)
  expect(rows.some(r => r.kind === 'frame' && r.item.node.frame.name === 'handle_request')).toBe(
    true,
  )
  // dispatch is collapsed into hidden-library
  expect(rows.some(r => r.kind === 'frame' && r.item.node.frame.name === 'dispatch')).toBe(false)

  // Expanding hidden-small group reveals fast_helper
  const hiddenSmallRow = rows.find(r => r.kind === 'hidden-small')!
  const expandedRows = flattenVisibleRows(tree, {
    expandedIds,
    expandedHiddenGroupIds: new Set([
      hiddenSmallRow.kind === 'hidden-small' ? hiddenSmallRow.groupId : '',
    ]),
    hideLibraryFrames: true,
    minProportion: 0.01,
    searchResults: null,
    denominator: profile.getTotalNonIdleWeight(),
  })
  expect(
    expandedRows.some(r => r.kind === 'frame' && r.item.node.frame.name === 'fast_helper'),
  ).toBe(true)
})

test('buildCallTree does not mark frames as library when profile has no app code', () => {
  const builder = new StackListProfileBuilder()
  builder.appendSampleWithWeight([makeFrame('runtime.main'), makeFrame('std::sort')], 10)
  const profile = builder.build()

  const tree = buildCallTree(profile, {
    minProportion: 0.01,
    hideLibraryFrames: true,
    searchResults: null,
  })

  expect(tree.hasAnyAppCode).toBe(false)
  expect(tree.roots[0].isLibrary).toBe(false)
  expect(tree.roots[0].visibleChildren[0].isLibrary).toBe(false)
})
