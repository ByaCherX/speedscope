import {HeatLevel, ProcessedCallTreeNode, getHeatLevel} from './call-tree-processor'
import {Profile} from './profile'

export type SourceLanguage =
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'go'
  | 'rust'
  | 'java'
  | 'csharp'
  | 'cpp'
  | 'ruby'
  | 'php'
  | 'text'

export interface FunctionRange {
  startLine: number // 1-based inclusive
  endLine: number // 1-based inclusive
}

export interface CallSiteMatch {
  node: ProcessedCallTreeNode
  name: string
  weight: number
}

export interface ExactFrameEntry {
  name: string
  totalWeight: number
  selfWeight: number
}

export interface LineCostAttribution {
  line: number
  totalWeight: number
  selfWeight: number
  proportion: number
  heatLevel: HeatLevel
  kind: 'exact' | 'header' | 'call-site'
  exactFrames: ExactFrameEntry[]
  callSites: CallSiteMatch[]
}

export type SyntaxTokenType =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'function'
  | 'decorator'

export interface SyntaxToken {
  type: SyntaxTokenType
  text: string
}

const SYNTHETIC_FRAME_NAMES = new Set([
  '[unknown]',
  '(idle)',
  '(garbage collector)',
  '(anonymous)',
  '<module>',
  '<lambda>',
  '(program)',
  '(root)',
  '(speedscope root)',
])

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function extractCallableSymbol(frameName: string): string | null {
  let cleaned = frameName.trim()
  if (!cleaned || SYNTHETIC_FRAME_NAMES.has(cleaned.toLowerCase())) {
    return null
  }
  if (cleaned.startsWith('<built-in') || cleaned.startsWith('<frozen')) {
    return null
  }
  cleaned = cleaned.replace(/^(async\s+|static\s+|public\s+|private\s+|protected\s+)/, '')
  const parenIdx = cleaned.indexOf('(')
  if (parenIdx > 0) {
    cleaned = cleaned.slice(0, parenIdx).trim()
  }
  const genericIdx = cleaned.indexOf('<')
  if (genericIdx > 0) {
    cleaned = cleaned.slice(0, genericIdx).trim()
  }
  const spaceIdx = cleaned.indexOf(' ')
  if (spaceIdx > 0) {
    cleaned = cleaned.slice(0, spaceIdx).trim()
  }
  const segments = cleaned.split(/\.|::|#|->/).filter(Boolean)
  if (segments.length === 0) return null
  const sym = segments[segments.length - 1]
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(sym)) return null
  return sym
}

function normalizePathSegments(raw: string): string[] {
  let cleaned = raw.trim()
  cleaned = cleaned.replace(/^file:\/\//i, '')
  cleaned = cleaned.replace(/^webpack:\/\/\/?/i, '')
  cleaned = cleaned.replace(/^vite:\/\/\/?/i, '')
  const qIdx = cleaned.indexOf('?')
  if (qIdx !== -1) cleaned = cleaned.slice(0, qIdx)
  cleaned = cleaned.replace(/\\/g, '/')
  cleaned = cleaned.replace(/^[a-zA-Z]:/, '')
  cleaned = cleaned.replace(/^\.\//, '')
  return cleaned.split('/').filter(Boolean)
}

export function doesFrameFileMatchRelativePath(
  frameFile: string | undefined,
  resolvedRelativePath: string,
): boolean {
  if (!frameFile) return false
  const frameSegs = normalizePathSegments(frameFile)
  const relSegs = normalizePathSegments(resolvedRelativePath)
  if (frameSegs.length === 0 || relSegs.length === 0) return false
  if (frameSegs[frameSegs.length - 1].toLowerCase() !== relSegs[relSegs.length - 1].toLowerCase()) {
    return false
  }
  const minLen = Math.min(frameSegs.length, relSegs.length)
  for (let i = 1; i <= minLen; i++) {
    if (
      frameSegs[frameSegs.length - i].toLowerCase() !== relSegs[relSegs.length - i].toLowerCase()
    ) {
      return false
    }
  }
  return true
}

function getIndentWidth(line: string): number {
  let indent = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === ' ') indent++
    else if (ch === '\t') indent += 4
    else break
  }
  return indent
}

function isBlankOrComment(line: string, language: SourceLanguage): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  if (language === 'python' || language === 'ruby') {
    return trimmed.startsWith('#')
  }
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')
}

function findDefinitionLineInLines(
  lines: string[],
  frameName: string,
  language: SourceLanguage,
): number | null {
  const sym = extractCallableSymbol(frameName)
  if (!sym) return null
  const esc = escapeRegExp(sym)
  const patterns =
    language === 'python'
      ? [new RegExp(`^\\s*(?:async\\s+)?def\\s+${esc}\\b`), new RegExp(`^\\s*class\\s+${esc}\\b`)]
      : [
          new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+${esc}\\b`),
          new RegExp(
            `^\\s*(?:export\\s+)?(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s+)?(?:\\(|[A-Za-z0-9_$]+\\s*=>|function\\b)`,
          ),
          new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${esc}\\s*\\(`),
          new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?fn\\s+${esc}\\b`),
          new RegExp(`^\\s*(?:[A-Za-z0-9_$<>\\[\\]\\s]+\\s+)?${esc}\\s*\\(`),
        ]

  for (let i = 0; i < lines.length; i++) {
    for (const re of patterns) {
      if (re.test(lines[i])) return i + 1
    }
  }
  return null
}

export function findFunctionRange(
  lines: string[],
  startLine: number | null,
  language: SourceLanguage,
  frameName: string,
): FunctionRange | null {
  if (lines.length === 0) return null

  let resolvedStart =
    startLine != null && startLine >= 1 && startLine <= lines.length
      ? startLine
      : findDefinitionLineInLines(lines, frameName, language)

  if (resolvedStart == null) return null

  if (language === 'python') {
    // If startLine landed on a decorator, walk down to def/class
    let headerIdx = resolvedStart - 1
    while (
      headerIdx < lines.length - 1 &&
      lines[headerIdx].trim().startsWith('@') &&
      headerIdx - (resolvedStart - 1) < 8
    ) {
      headerIdx++
    }
    // If startLine landed inside a multi-line signature or body, walk up at most 4 lines for def/class
    if (!/^\s*(?:async\s+)?(?:def|class)\b/.test(lines[headerIdx])) {
      for (let up = 1; up <= 4 && headerIdx - up >= 0; up++) {
        if (/^\s*(?:async\s+)?(?:def|class)\b/.test(lines[headerIdx - up])) {
          headerIdx = headerIdx - up
          break
        }
      }
    }

    const baseIndent = getIndentWidth(lines[headerIdx])
    let endIdx = headerIdx
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const line = lines[i]
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) {
        continue
      }
      const indent = getIndentWidth(line)
      if (indent <= baseIndent) {
        break
      }
      endIdx = i
    }
    return {startLine: headerIdx + 1, endLine: endIdx + 1}
  }

  if (
    language === 'typescript' ||
    language === 'javascript' ||
    language === 'go' ||
    language === 'rust' ||
    language === 'java' ||
    language === 'csharp' ||
    language === 'cpp' ||
    language === 'php'
  ) {
    const startIdx = resolvedStart - 1
    let depth = 0
    let seenOpenBrace = false
    let inBlockComment = false

    for (let i = startIdx; i < lines.length && i - startIdx < 800; i++) {
      const line = lines[i]
      let inString: string | null = null
      let escaped = false

      for (let c = 0; c < line.length; c++) {
        const ch = line[c]
        const next = c + 1 < line.length ? line[c + 1] : ''

        if (inBlockComment) {
          if (ch === '*' && next === '/') {
            inBlockComment = false
            c++
          }
          continue
        }

        if (inString) {
          if (escaped) {
            escaped = false
          } else if (ch === '\\') {
            escaped = true
          } else if (ch === inString) {
            inString = null
          }
          continue
        }

        if (ch === '/' && next === '/') {
          break
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true
          c++
          continue
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          inString = ch
          continue
        }

        if (ch === '{') {
          depth++
          seenOpenBrace = true
        } else if (ch === '}') {
          if (seenOpenBrace) {
            depth--
            if (depth <= 0) {
              return {startLine: resolvedStart, endLine: i + 1}
            }
          }
        }
      }

      // Stop scanning if we haven't seen `{` within 8 lines of signature
      if (!seenOpenBrace && i - startIdx >= 8) {
        break
      }
    }

    return {
      startLine: resolvedStart,
      endLine: Math.min(lines.length, resolvedStart + 40),
    }
  }

  return {
    startLine: resolvedStart,
    endLine: Math.min(lines.length, resolvedStart + 40),
  }
}

export interface ComputeLineAttributionOptions {
  lines: string[]
  language: SourceLanguage
  resolvedRelativePath: string
  profile: Profile
  selectedNode: ProcessedCallTreeNode
  denominator: number
  functionRange: FunctionRange | null
}

function getOrCreateLineEntry(
  map: Map<number, LineCostAttribution>,
  line: number,
): LineCostAttribution {
  let entry = map.get(line)
  if (!entry) {
    entry = {
      line,
      totalWeight: 0,
      selfWeight: 0,
      proportion: 0,
      heatLevel: 'muted',
      kind: 'header',
      exactFrames: [],
      callSites: [],
    }
    map.set(line, entry)
  }
  return entry
}

export function computeLineAttribution(
  options: ComputeLineAttributionOptions,
): Map<number, LineCostAttribution> {
  const {lines, language, resolvedRelativePath, profile, selectedNode, denominator, functionRange} =
    options
  const denom = denominator > 0 ? denominator : 1
  const result = new Map<number, LineCostAttribution>()

  // 1. Exact line-level attribution from profile frames matching this file
  const exactLineNumbers = new Set<number>()
  profile.forEachFrame(frame => {
    if (
      frame.line != null &&
      frame.line >= 1 &&
      frame.line <= lines.length &&
      doesFrameFileMatchRelativePath(frame.file, resolvedRelativePath)
    ) {
      exactLineNumbers.add(frame.line)
      const entry = getOrCreateLineEntry(result, frame.line)
      entry.kind = 'exact'
      entry.totalWeight += frame.getTotalWeight()
      entry.selfWeight += frame.getSelfWeight()
      entry.exactFrames.push({
        name: frame.name,
        totalWeight: frame.getTotalWeight(),
        selfWeight: frame.getSelfWeight(),
      })
    }
  })

  // 2. Ensure selected node's header line reflects This Call Total/Self
  const headerLine =
    functionRange?.startLine ??
    (selectedNode.node.frame.line != null &&
    selectedNode.node.frame.line >= 1 &&
    selectedNode.node.frame.line <= lines.length
      ? selectedNode.node.frame.line
      : null)

  if (headerLine != null) {
    const hasMultiLineExact = exactLineNumbers.size > 1
    const existing = result.get(headerLine)
    if (!existing || !hasMultiLineExact) {
      const entry = getOrCreateLineEntry(result, headerLine)
      entry.kind = existing?.kind === 'exact' && hasMultiLineExact ? 'exact' : 'header'
      entry.totalWeight = selectedNode.totalWeight
      entry.selfWeight = selectedNode.selfWeight
    }
  }

  // 3. Hybrid child call-site matching inside selected function body
  if (functionRange) {
    const allChildren = [...selectedNode.visibleChildren, ...selectedNode.hiddenSmallChildren].sort(
      (a, b) => b.totalWeight - a.totalWeight,
    )

    const bodyStart = Math.max(1, functionRange.startLine + 1)
    const bodyEnd = Math.min(lines.length, functionRange.endLine)

    for (const child of allChildren) {
      const sym = extractCallableSymbol(child.node.frame.name)
      if (!sym) continue
      const esc = escapeRegExp(sym)
      const callRegex = new RegExp(`(?:\\.|::|->|\\b)${esc}\\s*\\(`)
      const refRegex = new RegExp(`(?:\\.|::|->|\\bawait\\s+|\\b)${esc}\\b`)

      const matchedLines: number[] = []
      for (let ln = bodyStart; ln <= bodyEnd; ln++) {
        const lineText = lines[ln - 1]
        if (isBlankOrComment(lineText, language)) continue
        if (callRegex.test(lineText)) {
          matchedLines.push(ln)
        }
      }

      // Fallback to non-paren symbol reference (e.g., decorators, property access) if no direct `sym(` call
      if (matchedLines.length === 0) {
        for (let ln = bodyStart; ln <= bodyEnd; ln++) {
          const lineText = lines[ln - 1]
          if (isBlankOrComment(lineText, language)) continue
          if (refRegex.test(lineText)) {
            matchedLines.push(ln)
          }
        }
      }

      if (matchedLines.length > 0) {
        for (const ln of matchedLines) {
          const entry = getOrCreateLineEntry(result, ln)
          entry.callSites.push({
            node: child,
            name: child.node.frame.name,
            weight: child.totalWeight,
          })
          if (entry.kind !== 'exact') {
            entry.kind = 'call-site'
            entry.totalWeight = Math.min(
              selectedNode.totalWeight,
              entry.totalWeight + child.totalWeight,
            )
          }
        }
      }
    }
  }

  // Finalize proportions & heat levels
  result.forEach(entry => {
    entry.proportion = Math.min(1, entry.totalWeight / denom)
    entry.heatLevel = getHeatLevel(entry.proportion)
  })

  return result
}

const COMMON_KEYWORDS = new Set([
  'if',
  'else',
  'elif',
  'for',
  'while',
  'return',
  'break',
  'continue',
  'switch',
  'case',
  'default',
  'try',
  'catch',
  'except',
  'finally',
  'raise',
  'throw',
  'throws',
  'import',
  'from',
  'export',
  'as',
  'def',
  'async',
  'await',
  'class',
  'function',
  'const',
  'let',
  'var',
  'type',
  'interface',
  'enum',
  'struct',
  'impl',
  'fn',
  'func',
  'pub',
  'package',
  'public',
  'private',
  'protected',
  'static',
  'readonly',
  'new',
  'in',
  'is',
  'not',
  'and',
  'or',
  'with',
  'yield',
  'pass',
  'lambda',
  'true',
  'false',
  'null',
  'None',
  'True',
  'False',
  'undefined',
  'self',
  'this',
  'super',
  'match',
  'defer',
  'go',
  'select',
  'typeof',
  'instanceof',
  'void',
])

export function tokenizeLine(line: string, language: SourceLanguage): SyntaxToken[] {
  if (!line) return []
  const tokens: SyntaxToken[] = []
  let i = 0
  let plainStart = 0

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      tokens.push({type: 'plain', text: line.slice(plainStart, end)})
    }
  }

  const hashComments = language === 'python' || language === 'ruby'
  const slashComments = !hashComments && language !== 'text'

  while (i < line.length) {
    const ch = line[i]
    const next = i + 1 < line.length ? line[i + 1] : ''

    // Comments
    if ((hashComments && ch === '#') || (slashComments && ch === '/' && next === '/')) {
      flushPlain(i)
      tokens.push({type: 'comment', text: line.slice(i)})
      return tokens
    }

    if (slashComments && ch === '/' && next === '*') {
      flushPlain(i)
      const closeIdx = line.indexOf('*/', i + 2)
      const end = closeIdx !== -1 ? closeIdx + 2 : line.length
      tokens.push({type: 'comment', text: line.slice(i, end)})
      i = end
      plainStart = i
      continue
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      flushPlain(i)
      let j = i + 1
      let escaped = false
      while (j < line.length) {
        const sc = line[j]
        if (escaped) {
          escaped = false
        } else if (sc === '\\') {
          escaped = true
        } else if (sc === ch) {
          j++
          break
        }
        j++
      }
      tokens.push({type: 'string', text: line.slice(i, j)})
      i = j
      plainStart = i
      continue
    }

    // Decorators
    if (ch === '@' && /[A-Za-z_]/.test(next)) {
      flushPlain(i)
      let j = i + 1
      while (j < line.length && /[A-Za-z0-9_.]/.test(line[j])) {
        j++
      }
      tokens.push({type: 'decorator', text: line.slice(i, j)})
      i = j
      plainStart = i
      continue
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      flushPlain(i)
      let j = i
      while (j < line.length && /[0-9a-fA-FxXoObB._]/.test(line[j])) {
        j++
      }
      tokens.push({type: 'number', text: line.slice(i, j)})
      i = j
      plainStart = i
      continue
    }

    // Identifiers / Keywords / Function calls
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) {
        j++
      }
      const word = line.slice(i, j)
      if (COMMON_KEYWORDS.has(word)) {
        flushPlain(i)
        tokens.push({type: 'keyword', text: word})
        plainStart = j
      } else {
        // Look ahead for '(' ignoring spaces
        let k = j
        while (k < line.length && line[k] === ' ') k++
        if (k < line.length && line[k] === '(') {
          flushPlain(i)
          tokens.push({type: 'function', text: word})
          plainStart = j
        }
      }
      i = j
      continue
    }

    i++
  }

  flushPlain(line.length)
  return tokens
}
