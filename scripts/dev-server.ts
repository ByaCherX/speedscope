import * as esbuild from 'esbuild'
import {existsSync, mkdirSync} from 'fs'
import * as http from 'http'
import {buildOptions, generateIndexHtml} from './esbuild-shared'
import {createLocalSourceHandler} from './local-source-server'

interface CliArgs {
  sourceRoot: string | null
  port: number
}

function parseCliArgs(argv: string[]): CliArgs {
  let sourceRoot: string | null = process.env.SPEEDSCOPE_SOURCE_ROOT || null
  let port = 8000

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--source-root' && i + 1 < argv.length) {
      sourceRoot = argv[++i]
    } else if (arg.startsWith('--source-root=')) {
      sourceRoot = arg.slice('--source-root='.length)
    } else if (arg === '--port' && i + 1 < argv.length) {
      const parsed = Number(argv[++i])
      if (Number.isFinite(parsed) && parsed > 0) port = parsed
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length))
      if (Number.isFinite(parsed) && parsed > 0) port = parsed
    }
  }

  return {sourceRoot, port}
}

async function main() {
  const {sourceRoot, port} = parseCliArgs(process.argv.slice(2))

  const outdir = 'dist'
  if (!existsSync(outdir)) {
    mkdirSync(outdir)
  }

  const localSource = createLocalSourceHandler({initialSourceRoot: sourceRoot})

  const ctx = await esbuild.context({
    ...buildOptions,
    outdir,
    write: false,
    metafile: true,
    plugins: [
      {
        name: 'speedscope-dev-server',
        setup(build) {
          build.onEnd(buildResult => {
            generateIndexHtml({
              buildResult,
              outdir,
              servingProtocol: 'http',
            })
          })
        },
      },
    ],
  })

  await ctx.rebuild()

  const esbuildServer = await ctx.serve({
    servedir: outdir,
    host: '127.0.0.1',
    port: 0,
  })

  const server = http.createServer((req, res) => {
    const reqPath = req.url || '/'
    if (reqPath.startsWith('/api/local-source/')) {
      localSource.handleRequest(req, res).catch(err => {
        res.writeHead(500, {'Content-Type': 'application/json; charset=utf-8'})
        res.end(JSON.stringify({error: err instanceof Error ? err.message : 'Internal error'}))
      })
      return
    }

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: esbuildServer.port,
        path: reqPath,
        method: req.method,
        headers: req.headers,
      },
      proxyRes => {
        res.writeHead(proxyRes.statusCode || 500, proxyRes.headers)
        proxyRes.pipe(res)
      },
    )

    proxyReq.on('error', err => {
      if (!res.headersSent) {
        res.writeHead(502, {'Content-Type': 'text/plain; charset=utf-8'})
      }
      res.end(`Proxy error: ${err.message}`)
    })

    req.pipe(proxyReq)
  })

  server.listen(port, '127.0.0.1', () => {
    console.log(`Server is running at http://127.0.0.1:${port}`)
    const config = localSource.index.getConfig()
    if (config.sourceRoot) {
      console.log(`Local source root: ${config.sourceRoot} (${config.fileCount} files indexed)`)
    } else {
      console.log(
        'Local source panel ready (set root via --source-root <dir> or directly in Call Tree UI)',
      )
    }
  })
}

main()
