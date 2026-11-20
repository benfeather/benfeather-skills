// The install's bundle rule: the main script's VERSION dates every script, a trailer proves a copy
// is godot-dev's, and no script is written while any copy is newer.
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { installMcpExtension } from '../../src/mcp-extension/install-mcp-extension.ts'
import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import {
  addon,
  mainOutcome,
  bundleWithHelper,
  cleanProjects,
  project,
  roots,
  readCopy,
  registryReply,
  replace,
  seed,
  shipped,
  stamp,
  unversioned,
} from '../support/extension-project.ts'

afterEach(cleanProjects)

const withVersion = (version: number) =>
  shipped.replace(/^const VERSION := \d+$/mu, `const VERSION := ${version}`)
const shippedVersion = Number(/^const VERSION := (\d+)$/mu.exec(shipped)?.[1])
const compatible = () => Promise.resolve(registryReply([replace]))

it.each([
  ['as stamped', stamp(shipped)],
  ['with CRLF line endings', stamp(shipped).replaceAll('\n', '\r\n')],
])('leaves a current copy %s alone through its trailer', async (_case, copy) => {
  const { root, file, editor } = project(copy)
  utimesSync(file, 0, 0)
  for (const mode of [
    { ...editor, installAndCompile: () => Promise.reject(new Error('wrote')) },
    addon,
  ])
    for (const outcome of await installMcpExtension(root, mode))
      expect(outcome).toMatchObject({ found: 'current', installed: false, note: null })
  expect(readCopy(file)).toBe(copy)
  expect(statSync(file).mtimeMs).toBe(0)
})

it.each(['editor', 'addon'] as const)(
  'upgrades a stamped copy at a lower VERSION in %s mode',
  async (mode) => {
    const target = project(stamp(withVersion(shippedVersion - 1)))
    await expect(
      installMcpExtension(target.root, { editor: target.editor, addon }[mode]),
    ).resolves.toContainEqual(expect.objectContaining({ found: 'older', installed: true }))
    expect(readCopy(target.file)).toBe(stamp(shipped))
  },
)

it('treats a stamped copy at the shipped VERSION with another body as newer', async () => {
  const copy = stamp(`${shipped}# a newer godot-dev's change\n`)
  const { root, file, editor } = project(copy)
  await expect(
    installMcpExtension(root, { ...editor, refreshExtensions: compatible }),
  ).resolves.toContainEqual(expect.objectContaining({ found: 'newer', installed: false }))
  const offline = mainOutcome(await installMcpExtension(root, addon))
  expect(offline).toMatchObject({ found: 'newer', installed: false })
  expect(offline?.note).toContain('--replace-extension')
  expect(readCopy(file)).toBe(copy)
})

it.each([
  ['absent', null, `held by ${extensionPath} (newer)`],
  ['an unversioned newer', stamp("extends RefCounted\n# a newer godot-dev's helper\n"), '(newer)'],
])(
  'writes no script of a bundle whose main script is newer, with the helper %s',
  async (_case, helperCopy, helperNote) => {
    const { root, file, editor } = project(stamp(withVersion(999)))
    const { bundle, helperPath } = bundleWithHelper()
    const helperFile = join(root, helperPath)
    seed(helperFile, helperCopy)
    let checked = false
    const outcomes = await installMcpExtension(
      root,
      {
        ...editor,
        refreshExtensions: () => {
          checked = true
          return compatible()
        },
      },
      bundle,
    )
    expect(checked).toBe(true)
    const offline = await installMcpExtension(root, addon, bundle)
    for (const outcome of [...outcomes, ...offline]) expect(outcome.installed).toBe(false)
    expect(offline.find(({ path }) => path === helperPath)?.note).toContain(helperPath)
    expect(offline.find(({ path }) => path === helperPath)?.note).toContain(helperNote)
    expect(readCopy(file)).toBe(stamp(withVersion(999)))
    expect(readCopy(helperFile)).toBe(helperCopy)
  },
)

it.skipIf(process.getuid?.() === 0)(
  'puts back the scripts already written when an offline write fails partway',
  async () => {
    const { root, file } = project(unversioned)
    const { bundle, helperPath } = bundleWithHelper()
    // The helpers are written in name order, so the first is in place when the second fails.
    const firstHelper = join(dirname(helperPath), 'a_helper.gd')
    writeFileSync(join(bundle, 'a_helper.gd'), 'extends RefCounted\n')
    const helperFile = join(root, helperPath)
    const helperCopy = stamp('extends Node\n')
    writeFileSync(helperFile, helperCopy)
    chmodSync(helperFile, 0o444)
    await expect(installMcpExtension(root, addon, bundle)).rejects.toMatchObject({
      code: 'EACCES',
    })
    expect(readCopy(join(root, firstHelper))).toBeNull()
    expect(readCopy(file)).toBe(unversioned)
    expect(readCopy(helperFile)).toBe(helperCopy)
  },
)

it.each(['addons', dirname(extensionPath)])(
  'installs through a symlinked %s folder',
  async (folder) => {
    const { root, file } = project(null)
    const elsewhere = mkdtempSync(join(tmpdir(), 'godot-dev-linked-folder-'))
    roots.push(elsewhere)
    mkdirSync(dirname(join(root, folder)), { recursive: true })
    symlinkSync(elsewhere, join(root, folder))
    await installMcpExtension(root, addon)
    expect(readCopy(file)).toBe(stamp(shipped))
    expect(lstatSync(join(root, folder)).isSymbolicLink()).toBe(true)
  },
)

/** A project at the VERSION before the shipped one, holding a dropped stamped helper with a .uid. */
function olderWithStale() {
  const target = project(stamp(withVersion(shippedVersion - 1)))
  const folder = dirname(target.file)
  const files = {
    dropped: join(folder, 'dropped.gd'),
    unstamped: join(folder, 'mine.gd'),
    edited: join(folder, 'tweaked.gd'),
  }
  writeFileSync(files.dropped, stamp('extends RefCounted\n'))
  writeFileSync(`${files.dropped}.uid`, 'uid://dropped\n')
  writeFileSync(files.unstamped, 'extends RefCounted\n')
  writeFileSync(files.edited, `${stamp('extends RefCounted\n')}# edited by hand\n`)
  const kept = [files.unstamped, files.edited].map((file) => [file, readCopy(file)] as const)
  return { target, files, kept }
}

it.each(['editor', 'addon'] as const)(
  'removes the stamped scripts an older bundle had and the shipped one lacks in %s mode',
  async (mode) => {
    const { target, files, kept } = olderWithStale()
    const { bundle } = bundleWithHelper()
    const outcomes = await installMcpExtension(
      target.root,
      { editor: target.editor, addon }[mode],
      bundle,
    )
    expect(outcomes).toContainEqual(expect.objectContaining({ found: 'removed', installed: false }))
    expect(readCopy(files.dropped)).toBeNull()
    expect(readCopy(`${files.dropped}.uid`)).toBeNull()
    for (const [file, copy] of kept) expect(readCopy(file)).toBe(copy)
  },
)

it('puts back the removed scripts when the editor install fails', async () => {
  const { target, files } = olderWithStale()
  const { bundle } = bundleWithHelper()
  const dropped = readCopy(files.dropped)
  const failing = {
    ...target.editor,
    installAndCompile: () => Promise.reject(new Error('compile failed')),
    refreshExtensions: compatible,
  }
  await expect(installMcpExtension(target.root, failing, bundle)).rejects.toThrow('compile failed')
  expect(readCopy(files.dropped)).toBe(dropped)
  expect(readCopy(`${files.dropped}.uid`)).toBe('uid://dropped\n')
})

it('removes no script while the bundle is at the shipped VERSION', async () => {
  const { root, file } = project(stamp(shipped))
  const extra = join(dirname(file), 'extra.gd')
  writeFileSync(extra, stamp('extends RefCounted\n'))
  const { bundle } = bundleWithHelper()
  const outcomes = await installMcpExtension(root, addon, bundle)
  expect(outcomes.map(({ found }) => found)).not.toContain('removed')
  expect(readCopy(extra)).not.toBeNull()
})
