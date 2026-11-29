import * as fs from 'fs'
import * as http from 'http'
import * as path from 'path'
import {URL} from 'url'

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

export interface LocalSourceConfig {
  available: true
  sourceRoot: string | null
  cliConfigured: boolean
  fileCount: number
}

export interface ResolveCandidate {
  relativePath: string
  line: number | null
  score: number
}

export interface ResolvedSourceFile {
  relativePath: string
  absolutePath: string
  language: SourceLanguage
  content: string
  totalLines: number
  resolvedLine: number | null
  matchKind: 'path' | 'symbol'
}

export type ResolveResponse =
  | {status: 'no_root'}
  | {status: 'not_found'; candidates: ResolveCandidate[]}
  | {status: 'found'; match: ResolvedSourceFile; candidates: ResolveCandidate[]}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.tox',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'target',
  'bin',
  'obj',
  'coverage',
  '.idea',
  '.vscode',
  '.gradle',
])

const EXTENSION_LANGUAGE_MAP: {[ext: string]: SourceLanguage} = {
  '.py': 'python',
  '.pyw': 'python',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.kt': 'java',
  '.cs': 'csharp',
  '.c': 'cpp',
  '.h': 'cpp',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.rb': 'ruby',
  '.php': 'php',
}

const MAX_FILES = 20000
const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_SEARCH_FILES = 4000
const MAX_BODY_BYTES = 64 * 1024

const SYNTHETIC_NAMES = new Set([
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

export function detectLanguage(filePath: string): SourceLanguage {
  const ext = path.extname(filePath).toLowerCase()
  return EXTENSION_LANGUAGE_MAP[ext] || 'text'
}

function isCaseInsensitivePlatform(): boolean {
  return process.platform === 'win32'
}

export function safeResolveInsideRoot(rootRealPath: string, relPath: string): string | null {
  if (!relPath || relPath.indexOf('\0') !== -1) return null
  const normalizedRel = relPath.replace(/\\/g, '/')
  if (path.isAbsolute(relPath) || normalizedRel.startsWith('/')) {
    return null
  }
  const candidate = path.resolve(rootRealPath, normalizedRel)
  let candidateReal: string
  try {
    candidateReal = fs.realpathSync(candidate)
  } catch {
    return null
  }

  const rootCmp = isCaseInsensitivePlatform() ? rootRealPath.toLowerCase() : rootRealPath
  const candCmp = isCaseInsensitivePlatform() ? candidateReal.toLowerCase() : candidateReal

  if (candCmp === rootCmp || candCmp.startsWith(rootCmp + path.sep)) {
    return candidateReal
  }
  return null
}

function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8192)
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

function normalizeFrameFilePath(raw: string): string[] {
  let cleaned = raw.trim()
  cleaned = cleaned.replace(/^file:\/\//i, '')
  cleaned = cleaned.replace(/^webpack:\/\/\/?/i, '')
  cleaned = cleaned.replace(/^vite:\/\/\/?/i, '')
  const queryIdx = cleaned.indexOf('?')
  if (queryIdx !== -1) {
    cleaned = cleaned.slice(0, queryIdx)
  }
  cleaned = cleaned.replace(/\\/g, '/')
  cleaned = cleaned.replace(/^[a-zA-Z]:/, '')
  cleaned = cleaned.replace(/^\.\//, '')
  return cleaned.split('/').filter(Boolean)
}

function extractSymbolParts(frameName: string): {symbol: string; owner: string | null} | null {
  let cleaned = frameName.trim()
  if (!cleaned || SYNTHETIC_NAMES.has(cleaned.toLowerCase())) {
    return null
  }
  if (cleaned.startsWith('<built-in') || cleaned.startsWith('<frozen')) {
    return null
  }
  // Remove leading async / modifiers
  cleaned = cleaned.replace(/^(async\s+|static\s+|public\s+|private\s+|protected\s+)/, '')
  // Remove parameter list and return type suffix e.g. "foo(int, str)" -> "foo"
  const parenIdx = cleaned.indexOf('(')
  if (parenIdx > 0) {
    cleaned = cleaned.slice(0, parenIdx).trim()
  }
  // Remove trailing generic parameters e.g. "foo<T>"
  const genericIdx = cleaned.indexOf('<')
  if (genericIdx > 0) {
    cleaned = cleaned.slice(0, genericIdx).trim()
  }
  // Remove whitespace-separated annotations (e.g. "foo (app/bar.py:12)")
  const spaceIdx = cleaned.indexOf(' ')
  if (spaceIdx > 0) {
    cleaned = cleaned.slice(0, spaceIdx).trim()
  }

  const segments = cleaned.split(/\.|::|#|->/).filter(Boolean)
  if (segments.length === 0) return null
  const symbol = segments[segments.length - 1]
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(symbol)) {
    return null
  }
  const owner = segments.length >= 2 ? segments[segments.length - 2] : null
  return {symbol, owner}
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildDefinitionRegexes(symbol: string): RegExp[] {
  const esc = escapeRegExp(symbol)
  return [
    // Python / Ruby
    new RegExp(`^\\s*(?:async\\s+)?def\\s+${esc}\\b`),
    new RegExp(`^\\s*class\\s+${esc}\\b`),
    // JS / TS
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+${esc}\\b`),
    new RegExp(
      `^\\s*(?:export\\s+)?(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s+)?(?:\\(|[A-Za-z0-9_$]+\\s*=>|function\\b)`,
    ),
    // Go
    new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${esc}\\s*\\(`),
    // Rust
    new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?fn\\s+${esc}\\b`),
    // Methods in TS/JS/Java/C#/C++
    new RegExp(
      `^\\s*(?:(?:public|private|protected|static|async|override|virtual|final|inline|export)\\s+)*[A-Za-z0-9_$<>\\[\\]]*\\s*${esc}\\s*\\(`,
    ),
    new RegExp(`^\\s*(?:async\\s+)?${esc}\\s*\\([^;]*\\)\\s*(?::\\s*[^{]+)?\\{`),
  ]
}

function findSymbolLineInLines(lines: string[], frameName: string): number | null {
  const parts = extractSymbolParts(frameName)
  if (!parts) return null
  const regexes = buildDefinitionRegexes(parts.symbol)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const re of regexes) {
      if (re.test(line)) {
        return i + 1
      }
    }
  }
  return null
}

export class LocalSourceIndex {
  private sourceRoot: string | null = null
  private cliConfigured = false
  private files: string[] = []

  constructor(initialSourceRoot?: string | null) {
    if (initialSourceRoot) {
      this.setSourceRoot(initialSourceRoot, true)
    }
  }

  getConfig(): LocalSourceConfig {
    return {
      available: true,
      sourceRoot: this.sourceRoot,
      cliConfigured: this.cliConfigured,
      fileCount: this.files.length,
    }
  }

  setSourceRoot(root: string | null, fromCli: boolean = false): LocalSourceConfig {
    if (!root || !root.trim()) {
      this.sourceRoot = null
      this.files = []
      if (fromCli) this.cliConfigured = false
      return this.getConfig()
    }

    const resolved = path.resolve(root.trim())
    let realRoot: string
    try {
      realRoot = fs.realpathSync(resolved)
    } catch {
      throw new Error(`Directory not found: ${resolved}`)
    }

    let stat: fs.Stats
    try {
      stat = fs.statSync(realRoot)
    } catch {
      throw new Error(`Cannot access directory: ${realRoot}`)
    }
    if (!stat.isDirectory()) {
      throw new Error(`Path is not a directory: ${realRoot}`)
    }

    this.sourceRoot = realRoot
    if (fromCli) {
      this.cliConfigured = true
    }
    this.reindex()
    return this.getConfig()
  }

  reindex(): LocalSourceConfig {
    if (!this.sourceRoot) {
      this.files = []
      return this.getConfig()
    }

    const collected: string[] = []
    const root = this.sourceRoot

    const walk = (dir: string, relPrefix: string) => {
      if (collected.length >= MAX_FILES) return
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, {withFileTypes: true})
      } catch {
        return
      }

      for (const entry of entries) {
        if (collected.length >= MAX_FILES) return
        const name = entry.name
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(name)) continue
          const nextRel = relPrefix ? `${relPrefix}/${name}` : name
          walk(path.join(dir, name), nextRel)
        } else if (entry.isFile()) {
          const nextRel = relPrefix ? `${relPrefix}/${name}` : name
          collected.push(nextRel)
        }
      }
    }

    walk(root, '')
    collected.sort()
    this.files = collected
    return this.getConfig()
  }

  readFileSafe(
    relativePath: string,
    line?: number | null,
    matchKind: 'path' | 'symbol' = 'path',
    frameName?: string,
  ): ResolvedSourceFile {
    if (!this.sourceRoot) {
      throw new Error('No sourceRoot configured')
    }
    const realPath = safeResolveInsideRoot(this.sourceRoot, relativePath)
    if (!realPath) {
      throw new Error('Path is outside configured source root')
    }
    const stat = fs.statSync(realPath)
    if (!stat.isFile()) {
      throw new Error('Not a regular file')
    }
    if (stat.size > MAX_FILE_BYTES) {
      throw new Error('File exceeds 2 MB size limit')
    }
    const buf = fs.readFileSync(realPath)
    if (isBinaryBuffer(buf)) {
      throw new Error('Binary files cannot be displayed')
    }

    const content = buf.toString('utf8')
    const lines = content.split(/\r?\n/)
    let resolvedLine: number | null = null
    if (line != null && line >= 1 && line <= lines.length) {
      resolvedLine = line
    } else if (frameName) {
      resolvedLine = findSymbolLineInLines(lines, frameName)
    }

    return {
      relativePath: relativePath.replace(/\\/g, '/'),
      absolutePath: realPath,
      language: detectLanguage(realPath),
      content,
      totalLines: lines.length,
      resolvedLine,
      matchKind,
    }
  }

  private getContextDirPrefixes(contextFiles?: string[]): string[] {
    if (!contextFiles || contextFiles.length === 0) return []
    const prefixes: string[] = []
    for (const ctxFile of contextFiles) {
      const segs = normalizeFrameFilePath(ctxFile)
      if (segs.length >= 2) {
        prefixes.push(segs.slice(0, -1).join('/').toLowerCase())
      }
    }
    return prefixes
  }

  private scorePathCandidates(frameFile: string, contextPrefixes: string[]): ResolveCandidate[] {
    const querySegs = normalizeFrameFilePath(frameFile)
    if (querySegs.length === 0) return []
    const querySegsLower = querySegs.map(s => s.toLowerCase())
    const queryBaseLower = querySegsLower[querySegsLower.length - 1]

    const candidates: ResolveCandidate[] = []

    for (const rel of this.files) {
      const relSegs = rel.split('/')
      const relSegsLower = relSegs.map(s => s.toLowerCase())
      const relBaseLower = relSegsLower[relSegsLower.length - 1]
      if (relBaseLower !== queryBaseLower) continue

      let matched = 0
      let exactCaseMatches = 0
      const minLen = Math.min(querySegs.length, relSegs.length)
      for (let i = 1; i <= minLen; i++) {
        const q = querySegs[querySegs.length - i]
        const r = relSegs[relSegs.length - i]
        if (q.toLowerCase() !== r.toLowerCase()) break
        matched++
        if (q === r) exactCaseMatches++
      }

      if (matched === 0) continue

      let score = matched * 100 + exactCaseMatches * 10
      if (matched === relSegs.length && matched === querySegs.length) {
        score += 500
      } else if (matched === relSegs.length) {
        score += 200
      }

      const relLower = rel.toLowerCase()
      for (const prefix of contextPrefixes) {
        if (relLower.includes(prefix)) {
          score += 25
          break
        }
      }

      candidates.push({relativePath: rel, line: null, score})
    }

    candidates.sort((a, b) => b.score - a.score || a.relativePath.length - b.relativePath.length)
    return candidates.slice(0, 12)
  }

  private scoreSymbolCandidates(frameName: string, contextPrefixes: string[]): ResolveCandidate[] {
    if (!this.sourceRoot) return []
    const parts = extractSymbolParts(frameName)
    if (!parts) return []

    const regexes = buildDefinitionRegexes(parts.symbol)
    const ownerRegex = parts.owner ? new RegExp(`\\b${escapeRegExp(parts.owner)}\\b`) : null

    const searchableFiles = this.files.filter(f => detectLanguage(f) !== 'text')
    // Prioritize files sharing context directory
    const orderedFiles =
      contextPrefixes.length > 0
        ? [
            ...searchableFiles.filter(f => contextPrefixes.some(p => f.toLowerCase().includes(p))),
            ...searchableFiles.filter(f => !contextPrefixes.some(p => f.toLowerCase().includes(p))),
          ]
        : searchableFiles

    const candidates: ResolveCandidate[] = []
    let scanned = 0

    for (const rel of orderedFiles) {
      if (scanned >= MAX_SEARCH_FILES) break
      scanned++
      const realPath = safeResolveInsideRoot(this.sourceRoot, rel)
      if (!realPath) continue
      let stat: fs.Stats
      try {
        stat = fs.statSync(realPath)
      } catch {
        continue
      }
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue

      let text: string
      try {
        const buf = fs.readFileSync(realPath)
        if (isBinaryBuffer(buf)) continue
        text = buf.toString('utf8')
      } catch {
        continue
      }

      if (text.indexOf(parts.symbol) === -1) continue

      const lines = text.split(/\r?\n/)
      let bestLine: number | null = null
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        for (const re of regexes) {
          if (re.test(line)) {
            bestLine = i + 1
            break
          }
        }
        if (bestLine != null) break
      }

      if (bestLine == null) continue

      let score = 100
      if (ownerRegex && ownerRegex.test(text)) {
        score += 80
      }
      if (contextPrefixes.some(p => rel.toLowerCase().includes(p))) {
        score += 40
      }
      if (rel.toLowerCase().includes(parts.symbol.toLowerCase())) {
        score += 15
      }

      candidates.push({relativePath: rel, line: bestLine, score})
    }

    candidates.sort((a, b) => b.score - a.score || a.relativePath.length - b.relativePath.length)
    return candidates.slice(0, 12)
  }

  resolveFrame(params: {
    file?: string
    name: string
    line?: number
    contextFiles?: string[]
  }): ResolveResponse {
    if (!this.sourceRoot) {
      return {status: 'no_root'}
    }

    const contextPrefixes = this.getContextDirPrefixes(params.contextFiles)

    if (params.file) {
      const pathCandidates = this.scorePathCandidates(params.file, contextPrefixes)
      if (pathCandidates.length > 0) {
        for (const cand of pathCandidates) {
          try {
            const match = this.readFileSafe(cand.relativePath, params.line, 'path', params.name)
            return {
              status: 'found',
              match,
              candidates: pathCandidates.map(c => ({
                ...c,
                line: c.relativePath === match.relativePath ? match.resolvedLine : c.line,
              })),
            }
          } catch {
            // Try next candidate
          }
        }
      }
    }

    const symbolCandidates = this.scoreSymbolCandidates(params.name, contextPrefixes)
    if (symbolCandidates.length > 0) {
      for (const cand of symbolCandidates) {
        try {
          const targetLine = params.line ?? cand.line
          const match = this.readFileSafe(cand.relativePath, targetLine, 'symbol', params.name)
          return {
            status: 'found',
            match,
            candidates: symbolCandidates,
          }
        } catch {
          // Try next candidate
        }
      }
    }

    return {status: 'not_found', candidates: []}
  }
}

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

function extractHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase()
  if (trimmed.startsWith('[')) {
    const endIdx = trimmed.indexOf(']')
    return endIdx !== -1 ? trimmed.slice(0, endIdx + 1) : trimmed
  }
  const colonIdx = trimmed.indexOf(':')
  return colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed
}

export function isLocalRequest(req: http.IncomingMessage): boolean {
  const remoteAddr = req.socket?.remoteAddress
  if (
    remoteAddr &&
    remoteAddr !== '127.0.0.1' &&
    remoteAddr !== '::1' &&
    remoteAddr !== '::ffff:127.0.0.1'
  ) {
    return false
  }

  const hostHeader = req.headers.host
  if (hostHeader) {
    const hostname = extractHostname(hostHeader)
    if (!ALLOWED_LOCAL_HOSTS.has(hostname)) {
      return false
    }
  }

  const originHeader = req.headers.origin
  if (typeof originHeader === 'string' && originHeader) {
    try {
      const parsed = new URL(originHeader)
      if (!ALLOWED_LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
        return false
      }
    } catch {
      return false
    }
  }

  return true
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let totalBytes = 0
    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(JSON.parse(text))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', err => reject(err))
  })
}

export function createLocalSourceHandler(options: {initialSourceRoot?: string | null} = {}) {
  const index = new LocalSourceIndex(options.initialSourceRoot)

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!isLocalRequest(req)) {
      sendJson(res, 403, {error: 'Forbidden: local access only'})
      return
    }

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = reqUrl.pathname
    const method = (req.method || 'GET').toUpperCase()

    if (pathname === '/api/local-source/config' && method === 'GET') {
      sendJson(res, 200, index.getConfig())
      return
    }

    if (pathname === '/api/local-source/config' && method === 'POST') {
      try {
        const body = await readJsonBody(req)
        const nextRoot = typeof body?.sourceRoot === 'string' ? body.sourceRoot : null
        const config = index.setSourceRoot(nextRoot, false)
        sendJson(res, 200, config)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Invalid sourceRoot'
        sendJson(res, 400, {error: message})
      }
      return
    }

    if (pathname === '/api/local-source/refresh' && method === 'POST') {
      sendJson(res, 200, index.reindex())
      return
    }

    if (pathname === '/api/local-source/resolve' && method === 'POST') {
      try {
        const body = await readJsonBody(req)
        if (!body || typeof body.name !== 'string') {
          sendJson(res, 400, {error: 'Missing frame name'})
          return
        }
        const result = index.resolveFrame({
          file: typeof body.file === 'string' ? body.file : undefined,
          name: body.name,
          line: typeof body.line === 'number' ? body.line : undefined,
          contextFiles: Array.isArray(body.contextFiles)
            ? body.contextFiles.filter((x: unknown): x is string => typeof x === 'string')
            : undefined,
        })
        sendJson(res, 200, result)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to resolve frame'
        sendJson(res, 400, {error: message})
      }
      return
    }

    if (pathname === '/api/local-source/file' && method === 'GET') {
      const relPath = reqUrl.searchParams.get('path')
      const lineParam = reqUrl.searchParams.get('line')
      const line = lineParam != null ? Number(lineParam) : null
      if (!relPath) {
        sendJson(res, 400, {error: 'Missing path parameter'})
        return
      }
      try {
        const fileData = index.readFileSafe(relPath, Number.isFinite(line) ? line : null, 'path')
        sendJson(res, 200, fileData)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to read file'
        const status = message.includes('outside') ? 403 : 404
        sendJson(res, status, {error: message})
      }
      return
    }

    sendJson(res, 404, {error: 'Unknown local-source endpoint'})
  }

  return {index, handleRequest}
}
