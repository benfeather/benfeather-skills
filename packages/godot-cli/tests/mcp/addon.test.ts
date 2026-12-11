// mcp addon against a fake release folder: nothing reaches GitHub.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import { addonVersion, releaseBase, serverVersion } from '../../src/mcp/addon.ts'
import { editorProject } from '../support/editor-project.ts'
import { type Fakes, humanEditor } from '../support/fakes.ts'
import { packageRoot, withProcfs } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const addon = 'addons/godot_mcp_toolkit'

function project() {
  const { root, f } = editorProject(
    (close) => {
      cleanup.push(close)
    },
    {
      [`${addon}/plugin.cfg`]: 'version="1.1.0"\n',
      [`${addon}/old_only.gd`]: 'extends Node\n',
      [`${addon}/icon.svg`]: '<svg>old</svg>\n',
      [`${addon}/icon.svg.import`]: '[remap]\nimporter="texture"\n',
      [`${addon}/gone.png.import`]: '[remap]\nimporter="texture"\n',
    },
  )
  return { root, f }
}

/**
 * A release zip of version, holding the add-on's files, in f's release folder.
 * @param f - The fixture.
 * @param version - The version.
 * @param files - The files.
 */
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

/**
 * A local HTTP server for f's release folder, answering 404 for a release it lacks.
 * @param f - The fixture.
 * @returns A local HTTP server for f's release folder, answering 404 for a release it lacks.
 */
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

function addonCall(root: string, f: Readonly<Fakes>) {
  const env = f.env({ GODOT_CLI_MCP_RELEASES: releaseServer(f) })
  return (version?: string) =>
    inProcess(root, 'mcp addon', version === undefined ? {} : { version }, env)
}

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')

it.skipIf(Bun.which('python3') === null)(
  "mcp addon replaces the add-on with the release's, keeping the imports of what it still has",
  async () => {
    const { root, f } = project()
    release(f, '1.2.0', {
      [`${addon}/plugin.cfg`]: 'version="1.2.0"\n',
      [`${addon}/icon.svg`]: '<svg>new</svg>\n',
      [`${addon}/new.gd`]: 'extends Node\n',
    })
    const result = await addonCall(root, f)('1.2.0')
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ version: '1.2.0', previous: '1.1.0' })
    expect(addonVersion(root)).toBe('1.2.0')
    expect(existsSync(join(root, extensionPath))).toBe(true)
    expect(read(root, `${addon}/icon.svg`)).toBe('<svg>new</svg>\n')
    expect(read(root, `${addon}/icon.svg.import`)).toBe('[remap]\nimporter="texture"\n')
    expect(existsSync(join(root, `${addon}/new.gd`))).toBe(true)
    expect(existsSync(join(root, `${addon}/old_only.gd`))).toBe(false)
    expect(existsSync(join(root, `${addon}/gone.png.import`))).toBe(false)
    expect(readdirSync(join(root, '.tmp')).filter((name) => name.startsWith('mcp-addon'))).toEqual(
      [],
    )
  },
)

it.skipIf(Bun.which('python3') === null)(
  "mcp addon without a version installs the release of godot-cli's own server",
  async () => {
    const { root, f } = project()
    const version = serverVersion()
    release(f, version, { [`${addon}/plugin.cfg`]: `version="${version}"\n` })
    const result = await addonCall(root, f)()
    expect(result.error).toBeNull()
    expect(addonVersion(root)).toBe(version)
  },
)

it.skipIf(Bun.which('python3') === null)(
  'mcp addon keeps an edited extension and names it with the way to replace it',
  async () => {
    const { root, f } = project()
    const edited = 'extends Node\n'
    mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
    writeFileSync(join(root, extensionPath), edited)
    release(f, '1.2.0', { [`${addon}/plugin.cfg`]: 'version="1.2.0"\n' })
    const result = await addonCall(root, f)('1.2.0')
    const { note } = z.object({ note: z.string() }).parse(result.data)
    expect(note).toContain(extensionPath)
    expect(note).toContain('--replace-extension')
    expect(result.data).toHaveProperty(
      'extension',
      expect.arrayContaining([
        expect.objectContaining({ path: extensionPath, found: 'edited', installed: false }),
      ]),
    )
    expect(read(root, extensionPath)).toBe(edited)
  },
)

it('mcp addon of a version with no release changes nothing', async () => {
  const { root, f } = project()
  const result = await addonCall(root, f)('9.9.9')
  expect(result.error?.code).toBe('MCP_RELEASE_NOT_FOUND')
  expect(read(root, `${addon}/plugin.cfg`)).toBe('version="1.1.0"\n')
})

withProcfs(
  'mcp addon is refused while an editor has the main checkout open, even from a worktree',
  async () => {
    const { root, f } = project()
    release(f, '1.2.0', { [`${addon}/plugin.cfg`]: 'version="1.2.0"\n' })
    await humanEditor(f, root)
    const wt = join(root, '.tmp/wt')
    Bun.spawnSync(['git', 'worktree', 'add', '-q', '-b', 'side', wt], { cwd: root })
    const result = await addonCall(wt, f)('1.2.0')
    expect(result.error?.code).toBe('EDITOR_BUSY')
    expect(read(root, `${addon}/plugin.cfg`)).toBe('version="1.1.0"\n')
  },
)

withProcfs(
  'mcp addon --extension-only installs the extension alone, with an editor open, and no release',
  async () => {
    const { root, f } = project()
    await humanEditor(f, root)
    // No release is published, so any download would fail MCP_RELEASE_NOT_FOUND.
    const result = await inProcess(
      root,
      'mcp addon',
      { extensionOnly: true },
      f.env({ GODOT_CLI_MCP_RELEASES: releaseServer(f) }),
    )
    expect(result.error).toBeNull()
    expect(result.data).toHaveProperty(
      'installed',
      expect.arrayContaining([extensionPath]) as unknown,
    )
    expect(result.data).toHaveProperty('health.standing', 'current')
    expect(read(root, `${addon}/plugin.cfg`)).toBe('version="1.1.0"\n')
  },
)

it('mcp addon --extension-only refuses a version, which only the add-on release has', async () => {
  const { root, f } = project()
  const result = await inProcess(
    root,
    'mcp addon',
    { extensionOnly: true, version: '1.2.0' },
    f.env(),
  )
  expect(result.error?.code).toBe('INVALID_ARGUMENT')
  expect(existsSync(join(root, extensionPath))).toBe(false)
})

it("the toolset's lockfile installs one copy of zod, as the Godot MCP server needs", () => {
  const lock = z
    .looseObject({ packages: z.record(z.string(), z.tuple([z.string()], z.unknown())) })
    .parse(Bun.JSONC.parse(read(packageRoot, '../../bun.lock')))
  const zods = Object.values(lock.packages)
    .map(([spec]) => spec)
    .filter((spec) => spec.slice(0, spec.lastIndexOf('@')) === 'zod')
  expect(zods).toHaveLength(1)
})

it.skipIf(Bun.which('python3') === null)(
  'mcp addon refuses a release zip without the add-on, and installs one into a project that had none',
  async () => {
    const { root, f } = project()
    release(f, '1.3.0', { 'addons/other/plugin.cfg': 'version="1.3.0"\n' })
    const call = addonCall(root, f)
    expect((await call('1.3.0')).error?.code).toBe('MCP_RELEASE_INVALID')
    const bare = editorProject((close) => {
      cleanup.push(close)
    })
    release(bare.f, '1.2.0', { [`${addon}/plugin.cfg`]: 'version="1.2.0"\n' })
    expect((await addonCall(bare.root, bare.f)('1.2.0')).error).toBeNull()
    expect(addonVersion(bare.root)).toBe('1.2.0')
  },
)

it('mcp addon names the release it could not reach', async () => {
  const { root, f } = project()
  const unreachable = f.env({ GODOT_CLI_MCP_RELEASES: 'http://127.0.0.1:1' })
  const result = await inProcess(root, 'mcp addon', { version: '1.2.0' }, unreachable)
  expect(result.error?.code).toBe('MCP_RELEASE_NOT_FOUND')
})

it("a project's add-on version is null with no plugin.cfg or no version in it", () => {
  const { root } = project()
  writeFileSync(join(root, addon, 'plugin.cfg'), '[plugin]\nname="toolkit"\n')
  expect(addonVersion(root)).toBeNull()
  expect(addonVersion(join(root, 'nowhere'))).toBeNull()
})

it('the add-on downloads from GitHub unless GODOT_CLI_MCP_RELEASES names another server', () => {
  expect(new URL(releaseBase({})).hostname).toBe('github.com')
  expect(releaseBase({ GODOT_CLI_MCP_RELEASES: 'http://127.0.0.1:9' })).toBe('http://127.0.0.1:9')
})
