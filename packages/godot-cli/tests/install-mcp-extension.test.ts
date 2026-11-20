import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { installMcpExtension } from '../src/operations/install-mcp-extension.ts'
import { extensionPath } from '../src/operations/mcp-extension.ts'

const shipped = readFileSync(
  join(import.meta.dirname, '../gd/mcp_extension', basename(extensionPath)),
  'utf8',
)
const unversioned = readFileSync(
  join(import.meta.dirname, 'fixtures/mcp-extension-unversioned.gd.txt'),
  'utf8',
)

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true })
})

const scene = 'res://scene.tscn'
const replaceCall = {
  name: 'godot_dev_editor_replace_instance',
  arguments: { scene, node_path: 'node', new_scene: 'res://target.tscn' },
}
const saveCall = {
  name: 'godot_dev_editor_save_scene',
  arguments: { ...replaceCall.arguments, replacement: 'id' },
}
const inspectCall = { name: 'godot_dev_editor_inspect_scene', arguments: {} }
const addon = { kind: 'addon', replace: false } as const
const readCopy = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : null)

function project(copy: string | null) {
  const root = mkdtempSync(join(tmpdir(), 'godot-dev-mcp-extension-'))
  roots.push(root)
  const file = join(root, extensionPath)
  if (copy !== null) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, copy)
  }
  const editor = {
    kind: 'editor' as const,
    tools: [replaceCall],
    installAndCompile: (scripts: readonly { readonly path: string; readonly source: string }[]) => {
      for (const { path, source } of scripts) {
        const target = join(root, path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, source)
      }
      return Promise.resolve()
    },
    refreshExtensions: () => Promise.reject(new Error('Unexpected registry refresh')),
  }
  return { root, file, editor }
}

function stamp(body: string): string {
  return `${body}# godot-dev-sha256: ${createHash('sha256').update(body).digest('hex')}\n`
}

function bundleWithHelper(main = shipped) {
  const bundle = mkdtempSync(join(tmpdir(), 'godot-dev-extension-bundle-'))
  roots.push(bundle)
  const helperName = 'helper.gd'
  writeFileSync(join(bundle, basename(extensionPath)), main)
  writeFileSync(join(bundle, helperName), 'extends RefCounted\n')
  return { bundle, helperPath: join(dirname(extensionPath), helperName) }
}

it('installs the current shipped source with a checksum trailer in both modes', async () => {
  const { editor } = project(null)
  for (const { kind } of [editor, addon]) {
    const target = project(null)
    await installMcpExtension(target.root, kind === 'editor' ? target.editor : addon)
    expect(readCopy(target.file)).toBe(stamp(shipped))
  }
})

it('recognises an installed copy after the bundled source changes, including with CRLF', async () => {
  const { root, file, editor } = project(null)
  await installMcpExtension(root, editor)
  const installed = readFileSync(file, 'utf8')
  writeFileSync(file, installed.trimEnd().replaceAll('\n', '\r\n'))
  await expect(installMcpExtension(root, editor)).resolves.toContainEqual(
    expect.objectContaining({ path: extensionPath, found: 'current', installed: false }),
  )
  const { bundle, helperPath } = bundleWithHelper(`${shipped}\n# changed for a later release\n`)
  const results = await installMcpExtension(root, editor, bundle)
  expect(results).toContainEqual(
    expect.objectContaining({ path: extensionPath, found: 'older', installed: true }),
  )
  expect(results).toContainEqual(
    expect.objectContaining({ path: helperPath, found: 'absent', installed: true }),
  )
  expect(readCopy(join(root, helperPath))).toBe(stamp('extends RefCounted\n'))
})

it.each([
  ['an unrecognised file', 'extends Node\n'],
  ['an edited older shipped copy', `${unversioned}\n# local change\n`],
  ['an edited current copy', `# local change\n${stamp(shipped)}`],
  ['an edited stamped copy claiming a higher version', `const VERSION := 999\n${stamp(shipped)}`],
])('refuses to install over %s', async (_case, copy) => {
  const { root, file, editor } = project(copy)
  const install = installMcpExtension(root, editor)
  await expect(install).rejects.toMatchObject({ code: 'EXTENSION_UNRECOGNISED' })
  await expect(install).rejects.toThrow(file)
  await expect(install).rejects.toThrow('mcp addon --replace-extension')
  expect(readCopy(file)).toBe(copy)
})

it.each([
  ['script path', (file: string) => file],
  ['folder path', (file: string) => dirname(file)],
])(
  'rejects a blocked %s even with explicit opt-in and tells the caller to move it',
  async (_case, at) => {
    const { root, file } = project(null)
    const blocked = at(file)
    mkdirSync(dirname(blocked), { recursive: true })
    if (blocked === file) mkdirSync(blocked)
    else writeFileSync(blocked, '')
    const install = installMcpExtension(root, { ...addon, replace: true })
    await expect(install).rejects.toMatchObject({ code: 'EXTENSION_PATH_BLOCKED' })
    await expect(install).rejects.toThrow(`entry at ${blocked}`)
    await expect(install).rejects.not.toThrow('--replace-extension')
  },
)

it('upgrades a legacy copy with CRLF and no final newline', async () => {
  const { root, file, editor } = project(unversioned.trimEnd().replaceAll('\n', '\r\n'))
  await expect(installMcpExtension(root, editor)).resolves.toContainEqual(
    expect.objectContaining({ found: 'older', installed: true }),
  )
  expect(readCopy(file)).toBe(stamp(shipped))
})

it.each([
  ['removes the new file and folders', null],
  ['restores the prior shipped copy and preserves its UID', unversioned],
])('%s before refreshing the editor on a failed compile', async (_case, copy) => {
  const { root, file, editor } = project(copy)
  const uid = `${file}.uid`
  const uidText = 'uid://old\n'
  if (copy !== null) writeFileSync(uid, uidText)
  const compileFailure = new Error('Compile failed')
  let refreshed = false
  await expect(
    installMcpExtension(root, {
      ...editor,
      installAndCompile: async (scripts) => {
        await editor.installAndCompile(scripts)
        const written = readFileSync(file, 'utf8').replaceAll('\n', '\r\n').trimEnd()
        writeFileSync(file, written)
        if (copy === null) writeFileSync(uid, 'uid://new\n')
        throw compileFailure
      },
      refreshExtensions: () => {
        expect(readCopy(file)).toBe(copy)
        expect(readCopy(uid)).toBe(copy === null ? null : uidText)
        expect(existsSync(dirname(file))).toBe(copy !== null)
        expect(existsSync(join(root, 'addons'))).toBe(copy !== null)
        refreshed = true
        return Promise.resolve()
      },
    }),
  ).rejects.toBe(compileFailure)
  expect(refreshed).toBe(true)
  await installMcpExtension(root, editor)
  expect(readCopy(file)).toBe(stamp(shipped))
})

it('rolls back a multi-file install without deleting a concurrently edited copy', async () => {
  const { root, file, editor } = project(unversioned)
  const { bundle, helperPath } = bundleWithHelper()
  const helperFile = join(root, helperPath)
  const externalEdit = 'extends RefCounted\n# edited during install\n'
  const compileFailure = new Error('Compile failed')
  await expect(
    installMcpExtension(
      root,
      {
        ...editor,
        installAndCompile: async (scripts) => {
          await editor.installAndCompile(scripts)
          writeFileSync(helperFile, externalEdit)
          throw compileFailure
        },
        refreshExtensions: () => Promise.resolve(),
      },
      bundle,
    ),
  ).rejects.toBe(compileFailure)
  expect(readCopy(file)).toBe(unversioned)
  expect(readCopy(helperFile)).toBe(externalEdit)
})

it('keeps a restore failure as the cause of the compile error and still refreshes', async () => {
  const { root, file, editor } = project(null)
  const compileFailure = new Error('Compile failed')
  let refreshed = false
  const install = installMcpExtension(root, {
    ...editor,
    installAndCompile: async (scripts) => {
      await editor.installAndCompile(scripts)
      mkdirSync(`${file}.uid`)
      throw compileFailure
    },
    refreshExtensions: () => {
      refreshed = true
      return Promise.resolve()
    },
  })
  await expect(install).rejects.toBe(compileFailure)
  await expect(install).rejects.toHaveProperty('cause.code', 'ERR_FS_EISDIR')
  expect(refreshed).toBe(true)
})

function registryReply(commands: readonly unknown[]) {
  const text = JSON.stringify({ success: true, refreshed: true, commands })
  return [{ name: 'extensions_refresh', result: { content: [{ type: 'text', text }] } }]
}

const string = { type: 'string' }
const replace = {
  method: 'godot_dev_editor.replace_instance',
  input_schema: {
    type: 'object',
    properties: { scene: string, node_path: string, new_scene: string, optional: string },
    required: ['new_scene', 'scene'],
  },
}
const save = {
  method: 'godot_dev_editor.save_scene',
  input_schema: {
    type: 'object',
    properties: { scene: string, node_path: string, new_scene: string, replacement: string },
    required: ['scene', 'node_path', 'new_scene', 'replacement'],
  },
}
const inspect = { method: 'godot_dev_editor.inspect_scene' }
const newer = stamp(shipped.replace(/^const VERSION := \d+$/mu, 'const VERSION := 999'))

it('reuses a newer copy with compatible required and optional arguments for different tools', async () => {
  const { root, file, editor } = project(newer)
  await expect(
    installMcpExtension(root, {
      ...editor,
      tools: [replaceCall, saveCall, inspectCall],
      refreshExtensions: () => Promise.resolve(registryReply([inspect, save, replace])),
    }),
  ).resolves.toContainEqual(expect.objectContaining({ found: 'newer', installed: false }))
  expect(readCopy(file)).toBe(newer)
})

it.each([
  ['has a missing command', [replace]],
  [
    'requires an unsent argument',
    [replace, { ...save, input_schema: { ...save.input_schema, required: ['missing'] } }],
  ],
  [
    'gives a sent argument a different type',
    [
      replace,
      {
        ...save,
        input_schema: {
          ...save.input_schema,
          properties: { ...save.input_schema.properties, replacement: { type: 'integer' } },
        },
      },
    ],
  ],
  ['puts a tool in an on-demand group', [replace, { ...save, group: { keywords: ['save'] } }]],
])('refuses a newer copy that %s', async (_case, commands) => {
  const { root, file, editor } = project(newer)
  await expect(
    installMcpExtension(root, {
      ...editor,
      tools: [replaceCall, saveCall],
      refreshExtensions: () => Promise.resolve(registryReply(commands)),
    }),
  ).rejects.toMatchObject({ code: 'EXTENSION_INCOMPATIBLE' })
  expect(readCopy(file)).toBe(newer)
})

it.each([
  ['edited', 'extends Node\n'],
  ['newer', newer],
])(
  'reports skipping an %s offline copy and replaces it with explicit opt-in',
  async (_case, copy) => {
    const { root, file } = project(copy)
    const [result] = await installMcpExtension(root, addon)
    expect(result?.note).toContain(extensionPath)
    expect(result?.note).toContain('mcp addon --replace-extension')
    expect(readCopy(file)).toBe(copy)
    await installMcpExtension(root, { ...addon, replace: true })
    expect(readCopy(file)).toBe(stamp(shipped))
  },
)
