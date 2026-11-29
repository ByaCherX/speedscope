/** @jest-environment node */

import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import {EventEmitter} from 'events'
import {createLocalSourceHandler, LocalSourceIndex} from './local-source-server'

function createMockResponse() {
  let statusCode = 0
  let body = ''
  const headers: {[k: string]: string} = {}
  const res = {
    writeHead(code: number, hdrs?: {[k: string]: string}) {
      statusCode = code
      if (hdrs) {
        Object.assign(headers, hdrs)
      }
    },
    end(chunk?: string) {
      if (chunk) body += chunk
    },
    getStatus: () => statusCode,
    getJson: () => (body ? JSON.parse(body) : null),
  }
  return res as unknown as http.ServerResponse & {
    getStatus: () => number
    getJson: () => any
  }
}

function createMockRequest(options: {
  method: string
  url: string
  host?: string
  origin?: string
  remoteAddress?: string
  body?: unknown
}): http.IncomingMessage {
  const emitter = new EventEmitter() as http.IncomingMessage & {
    destroy: () => void
  }
  emitter.method = options.method
  emitter.url = options.url
  emitter.headers = {
    host: options.host ?? '127.0.0.1:8000',
  }
  if (options.origin !== undefined) {
    emitter.headers.origin = options.origin
  }
  emitter.socket = {
    remoteAddress: options.remoteAddress ?? '127.0.0.1',
  } as any
  emitter.destroy = () => {}

  if (options.body !== undefined) {
    process.nextTick(() => {
      emitter.emit('data', Buffer.from(JSON.stringify(options.body), 'utf8'))
      emitter.emit('end')
    })
  } else {
    process.nextTick(() => {
      emitter.emit('end')
    })
  }

  return emitter
}

describe('LocalSourceIndex & createLocalSourceHandler', () => {
  let tmpRoot: string
  let projectDir: string
  let outsideDir: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'speedscope-local-src-'))
    projectDir = path.join(tmpRoot, 'project')
    outsideDir = path.join(tmpRoot, 'outside')

    fs.mkdirSync(path.join(projectDir, 'services'), {recursive: true})
    fs.mkdirSync(path.join(projectDir, 'workers'), {recursive: true})
    fs.mkdirSync(path.join(projectDir, '.git'), {recursive: true})
    fs.mkdirSync(path.join(projectDir, 'node_modules', 'pkg'), {recursive: true})
    fs.mkdirSync(outsideDir, {recursive: true})

    fs.writeFileSync(
      path.join(projectDir, 'services', 'order.py'),
      [
        'def calculate_total(items):',
        '    subtotal = sum(item.price for item in items)',
        '    return subtotal',
        '',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(projectDir, 'services', 'helper.ts'),
      [
        'export function renderReport(rows: string[]): string {',
        '  return rows.join("\\n")',
        '}',
        '',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(projectDir, 'workers', 'order.py'),
      ['def calculate_total(items):', '    return 0', ''].join('\n'),
    )
    fs.writeFileSync(path.join(projectDir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    fs.writeFileSync(path.join(projectDir, 'node_modules', 'pkg', 'index.js'), 'export {}\n')
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET\n')
  })

  afterEach(() => {
    const rmDirRecursive = (dir: string) => {
      if (!fs.existsSync(dir)) return
      for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          rmDirRecursive(full)
        } else {
          fs.unlinkSync(full)
        }
      }
      fs.rmdirSync(dir)
    }
    rmDirRecursive(tmpRoot)
  })

  it('ignores .git and node_modules when indexing', () => {
    const index = new LocalSourceIndex(projectDir)
    const config = index.getConfig()
    expect(config.fileCount).toBe(3)
  })

  it('resolves Docker and Windows paths via longest suffix matching', () => {
    const index = new LocalSourceIndex(projectDir)
    const dockerRes = index.resolveFrame({
      file: '/app/services/order.py',
      name: 'calculate_total',
      line: 2,
    })
    expect(dockerRes.status).toBe('found')
    if (dockerRes.status === 'found') {
      expect(dockerRes.match.relativePath).toBe('services/order.py')
      expect(dockerRes.match.resolvedLine).toBe(2)
      expect(dockerRes.match.matchKind).toBe('path')
    }

    const winRes = index.resolveFrame({
      file: 'C:\\ci\\build\\workers\\order.py',
      name: 'calculate_total',
    })
    expect(winRes.status).toBe('found')
    if (winRes.status === 'found') {
      expect(winRes.match.relativePath).toBe('workers/order.py')
      expect(winRes.match.resolvedLine).toBe(1)
    }
  })

  it('falls back to symbol search and uses contextFiles to break ties', () => {
    const index = new LocalSourceIndex(projectDir)
    const res = index.resolveFrame({
      name: 'calculate_total',
      contextFiles: ['/app/workers/task.py'],
    })
    expect(res.status).toBe('found')
    if (res.status === 'found') {
      expect(res.match.relativePath).toBe('workers/order.py')
      expect(res.match.matchKind).toBe('symbol')
      expect(res.candidates.length).toBe(2)
    }

    const tsRes = index.resolveFrame({
      name: 'renderReport',
    })
    expect(tsRes.status).toBe('found')
    if (tsRes.status === 'found') {
      expect(tsRes.match.relativePath).toBe('services/helper.ts')
      expect(tsRes.match.language).toBe('typescript')
    }
  })

  it('blocks path traversal and non-localhost requests with 403', async () => {
    const {handleRequest} = createLocalSourceHandler({initialSourceRoot: projectDir})

    const traversalRes = createMockResponse()
    await handleRequest(
      createMockRequest({
        method: 'GET',
        url: '/api/local-source/file?path=../outside/secret.txt',
      }),
      traversalRes,
    )
    expect(traversalRes.getStatus()).toBe(403)

    const badHostRes = createMockResponse()
    await handleRequest(
      createMockRequest({
        method: 'GET',
        url: '/api/local-source/config',
        host: 'evil.example.com:8000',
      }),
      badHostRes,
    )
    expect(badHostRes.getStatus()).toBe(403)

    const badOriginRes = createMockResponse()
    await handleRequest(
      createMockRequest({
        method: 'GET',
        url: '/api/local-source/config',
        origin: 'https://evil.example.com',
      }),
      badOriginRes,
    )
    expect(badOriginRes.getStatus()).toBe(403)
  })

  it('updates sourceRoot via POST /api/local-source/config and rejects invalid dirs', async () => {
    const {handleRequest} = createLocalSourceHandler()

    const badRes = createMockResponse()
    await handleRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/local-source/config',
        body: {sourceRoot: path.join(tmpRoot, 'does-not-exist')},
      }),
      badRes,
    )
    expect(badRes.getStatus()).toBe(400)

    const goodRes = createMockResponse()
    await handleRequest(
      createMockRequest({
        method: 'POST',
        url: '/api/local-source/config',
        body: {sourceRoot: projectDir},
      }),
      goodRes,
    )
    expect(goodRes.getStatus()).toBe(200)
    expect(goodRes.getJson().fileCount).toBe(3)
  })
})

