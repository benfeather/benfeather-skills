// mcp upgrade against a fake release folder and a fake bun: nothing reaches GitHub or npm.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { zodCopies } from '../src/operations/mcp-upgrade.ts'
import { editorProject } from './editor-project.ts'
import { humanEditor, type Fakes } from './fakes.ts'
import { checkout } from './fixtures.ts'
import { inProcess } from './in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

// Records each call; add pins the server and installs its package.json, pinning FAKE_SERVER_ZOD;
// install writes a lockfile with the overridden zod, and a second copy under FAKE_SECOND_ZOD.
const fakeBun = `#!${process.execPath}
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
appendFileSync(process.env.FAKE_BUN_LOG, JSON.stringify(args) + '\\n')
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
if (args[0] === 'add') {
  const version = args.at(-1).split('@').at(-1)
  manifest.dependencies['@npgamedev/godot-mcp-server'] = version
  writeFileSync('package.json', JSON.stringify(manifest, null, 2) + '\\n')
  mkdirSync('node_modules/@npgamedev/godot-mcp-server', { recursive: true })
  writeFileSync('node_modules/@npgamedev/godot-mcp-server/package.json',
    JSON.stringify({ version, dependencies: { zod: process.env.FAKE_SERVER_ZOD } }))
}
if (args[0] === 'install') {
  const packages = { zod: ['zod@' + manifest.overrides.zod, '', {}, 'sha512-a'] }
  if (process.env.FAKE_SECOND_ZOD)
    packages['@npgamedev/godot-mcp-server/zod'] = ['zod@' + process.env.FAKE_SECOND_ZOD, '', {}, 'sha512-b']
  writeFileSync('bun.lock', '{\\n  "lockfileVersion": 1,\\n  "packages": ' + JSON.stringify(packages) + ',\\n}\\n')
}
`

const addon = 'addons/godot_mcp_toolkit'

function project() {
  const { root, f } = editorProject(
    (close) => {
      cleanup.push(close)
    },
    {
      'package.json': `${JSON.stringify(
        {
          dependencies: { '@npgamedev/godot-mcp-server': '1.1.0', 'zod': '4.6.7' },
          overrides: { zod: '4.6.7' },
        },
        null,
        2,
      )}\n`,
      [`${addon}/plugin.cfg`]: 'version="1.1.0"\n',
      [`${addon}/old_only.gd`]: 'extends Node\n',
      [`${addon}/icon.svg`]: '<svg>old</svg>\n',
      [`${addon}/icon.svg.import`]: '[remap]\nimporter="texture"\n',
      [`${addon}/gone.png.import`]: '[remap]\nimporter="texture"\n',
    },
  )
  fakeBunIn(f)
  return { root, f }
}

function fakeBunIn(f: Readonly<Fakes>): void {
  writeFileSync(join(f.bin, 'bun'), fakeBun)
  chmodSync(join(f.bin, 'bun'), 0o755)
}

/** A release zip of version, holding the add-on's files, in f's release folder. */
function release(f: Readonly<Fakes>, version: string, files: Readonly<Record<string, string>>) {
  const folder = join(f.dir, 'release-src', version)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  const zip = join(f.dir, 'releases', `v${version}`, `godot-mcp-toolkit-${version}.zip`)
  mkdirSync(dirname(zip), { recursive: true })
  expect(
    Bun.spawnSync(['python3', '-I', '-m', 'zipfile', '-c', zip, 'addons'], { cwd: folder })
      .exitCode,
  ).toBe(0)
}

/** A local HTTP server for f's release folder, answering 404 for a release it lacks. */
function releaseServer(f: Readonly<Fakes>): string {
  const served = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const file = Bun.file(join(f.dir, 'releases', new URL(request.url).pathname))
      return file
        .exists()
        .then((found) => (found ? new Response(file) : new Response('Not Found', { status: 404 })))
    },
  })
  cleanup.push(() => {
    void served.stop(true)
  })
  return served.url.href.replace(/\/$/u, '')
}

function upgrade(root: string, f: Readonly<Fakes>, extra: Readonly<Record<string, string>> = {}) {
  const env = f.env({
    PATH: `${f.bin}:${process.env['PATH'] ?? ''}`,
    GODOT_DEV_MCP_RELEASES: releaseServer(f),
    FAKE_BUN_LOG: join(f.dir, 'bun.log'),
    FAKE_SERVER_ZOD: '4.7.0',
    ...extra,
  })
  return (version: string) => inProcess(root, 'mcp upgrade', { version }, env)
}

const bunCalls = (f: Readonly<Fakes>): string[][] =>
  existsSync(join(f.dir, 'bun.log'))
    ? readFileSync(join(f.dir, 'bun.log'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as string[])
    : []

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')

test.skipIf(Bun.which('python3') === null)(
  "mcp upgrade pins the server, replaces the add-on with the release's keeping its imports, and pins the server's zod",
  async () => {
    const { root, f } = project()
    release(f, '1.2.0', {
      [`${addon}/plugin.cfg`]: 'version="1.2.0"\n',
      [`${addon}/icon.svg`]: '<svg>new</svg>\n',
      [`${addon}/new.gd`]: 'extends Node\n',
    })
    const result = await upgrade(root, f)('1.2.0')
    expect(result.error).toBeNull()
    expect(bunCalls(f)).toEqual([
      ['add', '--exact', '@npgamedev/godot-mcp-server@1.2.0'],
      ['install'],
    ])
    expect(read(root, `${addon}/plugin.cfg`)).toBe('version="1.2.0"\n')
    expect(read(root, `${addon}/icon.svg`)).toBe('<svg>new</svg>\n')
    expect(read(root, `${addon}/icon.svg.import`)).toBe('[remap]\nimporter="texture"\n')
    expect(existsSync(join(root, `${addon}/new.gd`))).toBe(true)
    expect(existsSync(join(root, `${addon}/old_only.gd`))).toBe(false)
    expect(existsSync(join(root, `${addon}/gone.png.import`))).toBe(false)
    expect(JSON.parse(read(root, 'package.json'))).toEqual({
      dependencies: { '@npgamedev/godot-mcp-server': '1.2.0', 'zod': '4.7.0' },
      overrides: { zod: '4.7.0' },
    })
    expect(
      readdirSync(join(root, '.tmp')).filter((name) => name.startsWith('mcp-upgrade')),
    ).toEqual([])
  },
)

test.skipIf(Bun.which('python3') === null)(
  'mcp upgrade fails when the install leaves two copies of zod, naming them',
  async () => {
    const { root, f } = project()
    release(f, '1.2.0', { [`${addon}/plugin.cfg`]: 'version="1.2.0"\n' })
    const result = await upgrade(root, f, { FAKE_SECOND_ZOD: '4.1.0' })('1.2.0')
    expect(result.error?.code).toBe('DEPENDENCY_DUPLICATED')
    expect(result.error?.message).toContain('zod@4.1.0')
  },
)

test('mcp upgrade of a version with no release changes nothing', async () => {
  const { root, f } = project()
  const result = await upgrade(root, f)('9.9.9')
  expect(result.error?.code).toBe('MCP_RELEASE_NOT_FOUND')
  expect(bunCalls(f)).toEqual([])
  expect(read(root, `${addon}/plugin.cfg`)).toBe('version="1.1.0"\n')
})

test('mcp upgrade is refused while an editor has the main checkout open, even from a worktree', async () => {
  const { root, f } = project()
  release(f, '1.2.0', { [`${addon}/plugin.cfg`]: 'version="1.2.0"\n' })
  await humanEditor(f, root)
  const wt = join(root, '.tmp/wt')
  Bun.spawnSync(['git', 'worktree', 'add', '-q', '-b', 'side', wt], { cwd: root })
  const result = await upgrade(wt, f)('1.2.0')
  expect(result.error?.code).toBe('EDITOR_BUSY')
  expect(bunCalls(f)).toEqual([])
}, 30_000)

test('the lockfile installs one copy of zod, as the Godot MCP server needs', () => {
  expect(zodCopies(read(checkout, 'bun.lock'))).toHaveLength(1)
})
