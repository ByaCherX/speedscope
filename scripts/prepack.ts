import {execFileSync} from 'child_process'
import * as fs from 'fs'
import * as path from 'path'

type ServingProtocol = 'http' | 'file'

interface PrepackArgs {
  outdir: string
  protocol: ServingProtocol
}

function printUsage(): void {
  console.error('Usage: prepack.ts --outdir <output_directory> --protocol <serving_protocol>')
  console.error("serving_protocol must be either 'http' or 'file'")
}

function parseArgs(argv: string[]): PrepackArgs {
  let outdir: string | undefined
  let protocol: string | undefined

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--outdir' && i + 1 < argv.length) {
      outdir = argv[++i]
    } else if (arg.startsWith('--outdir=')) {
      outdir = arg.slice('--outdir='.length)
    } else if (arg === '--protocol' && i + 1 < argv.length) {
      protocol = argv[++i]
    } else if (arg.startsWith('--protocol=')) {
      protocol = arg.slice('--protocol='.length)
    } else {
      console.error(`Unknown argument: ${arg}`)
      printUsage()
      process.exit(1)
    }
  }

  if (!outdir || !protocol) {
    printUsage()
    process.exit(1)
  }

  if (protocol !== 'http' && protocol !== 'file') {
    console.error("Error: serving_protocol must be either 'http' or 'file'")
    process.exit(1)
  }

  return {
    outdir: path.resolve(process.cwd(), outdir),
    protocol,
  }
}

function removeDirSync(targetPath: string): void {
  if (!fs.existsSync(targetPath)) {
    return
  }

  const stat = fs.lstatSync(targetPath)
  if (!stat.isDirectory()) {
    fs.unlinkSync(targetPath)
    return
  }

  for (const entry of fs.readdirSync(targetPath)) {
    removeDirSync(path.join(targetPath, entry))
  }
  fs.rmdirSync(targetPath)
}

function main(): void {
  const {outdir, protocol} = parseArgs(process.argv.slice(2))
  const repoRoot = path.resolve(__dirname, '..')

  // Clean out the release directory
  removeDirSync(outdir)
  fs.mkdirSync(outdir, {recursive: true})

  // Place info about the current commit into the build dir to easily identify releases
  const pkgJsonPath = path.join(repoRoot, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {name: string; version: string}
  const timestamp = new Date().toString()
  const gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim()
  fs.writeFileSync(
    path.join(outdir, 'release.txt'),
    `${pkg.name}@${pkg.version}\n${timestamp}\n${gitCommit}\n`,
    'utf8',
  )

  // Place a json schema for the file format into the build directory too
  const schemaScript = path.join(repoRoot, 'scripts', 'generate-file-format-schema-json.js')
  const schemaJson = execFileSync(process.execPath, [schemaScript], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  fs.writeFileSync(path.join(outdir, 'file-format-schema.json'), schemaJson, 'utf8')

  // Include licenses
  // https://github.com/jlfwong/speedscope/pull/412
  fs.copyFileSync(
    path.join(repoRoot, 'assets', 'source-code-pro', 'LICENSE.md'),
    path.join(outdir, 'source-code-pro.LICENSE.md'),
  )

  // Build the release bundle
  const tsxCli = path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const buildReleaseScript = path.join(repoRoot, 'scripts', 'build-release.ts')
  execFileSync(
    process.execPath,
    [tsxCli, buildReleaseScript, '--outdir', outdir, '--protocol', protocol],
    {
      cwd: repoRoot,
      stdio: 'inherit',
    },
  )
}

main()

