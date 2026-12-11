// A checkout setup never readied (#142): its LFS files are still pointers, or it has no import
// cache. An import there marks each pointer's tracked .import file invalid, and Godot then skips
// those assets on every later import, so the operations that start Godot refuse it first, and an
// import puts back the .import files an earlier failed one invalidated.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, type Result, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { importProject } from '../../src/engine/godot.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture, inNamespace } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { cleanup as mergeCleanup, commit, gateRuns, merge, repos } from '../support/merge-repos.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of [...cleanup.splice(0), ...mergeCleanup.splice(0)].toReversed()) close()
})

const pointer =
  'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 15491\n'
const imported =
  '[remap]\n\nimporter="texture"\ntype="CompressedTexture2D"\nuid="uid://bvo0uao7deu0q"\npath="res://.godot/imported/icon.png-91b0.ctex"\n\n[deps]\n\nsource_file="res://icon.png"\ndest_files=["res://.godot/imported/icon.png-91b0.ctex"]\n'
// What Godot writes over it when the source fails to import, as a pointer file does.
const invalidated =
  '[remap]\n\nimporter="texture"\ntype="CompressedTexture2D"\nuid="uid://bvo0uao7deu0q"\nvalid=false\n\n[deps]\n\nsource_file="res://icon.png"\n'

/**
 * A checkout with a tracked LFS texture and its .import file; set up unless `setUp` is false.
 * @param icon - The icon.
 * @param setUp - Whether set up.
 * @returns A checkout with a tracked LFS texture and its .import file.
 */
function checkoutWith(icon: string, setUp = true) {
  const f = fixture(
    {
      'project.godot': '[application]\n',
      '.gitattributes': '*.png filter=lfs diff=lfs merge=lfs -text\n',
      'icon.png': icon,
      'icon.png.import': imported,
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/fine_test.gd': 'extends GutTest\n',
    },
    { setUp },
  )
  cleanup.push(f.close)
  return f
}

/**
 * Whether the error is setup's refusal, naming godot-cli setup.
 * @param error - The error.
 * @returns Whether the error is setup's refusal, naming godot-cli setup.
 */
const refuses = (error: Result['error']) =>
  error?.code === 'SETUP_REQUIRED' && error.message.includes('godot-cli setup')

it('the operations that start Godot refuse a checkout whose LFS files are still pointers', async () => {
  const f = checkoutWith(pointer)
  for (const [name, input] of [
    ['verify', {}],
    ['import', {}],
    ['test', {}],
    ['engine run', { forward: ['--headless', '--quit'] }],
    ['editor start', {}],
  ] as const) {
    // A Godot that does nothing, so an operation that failed to refuse starts no real editor.
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    const result = await inProcess(f.ws.root, name, input, { ...ownEnv(), GODOT: 'false' })
    expect([name, refuses(result.error)]).toEqual([name, true])
    expect([name, result.error?.message]).toEqual([name, expect.stringContaining('icon.png')])
  }
  // Nothing ran, so nothing rewrote the .import file.
  expect(f.changes()).toEqual([''])
})

it('a refusal over more pointers than it shows names the first and says there are more', async () => {
  const f = checkoutWith(pointer)
  for (const name of ['a.png', 'b.png', 'c.png']) f.write(name, pointer)
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'More pointers'])
  const result = await inProcess(f.ws.root, 'import', {}, { ...ownEnv(), GODOT: 'false' })
  expect(result.error?.message).toMatch(/^4 LFS files are still pointers \([^)]+, \.\.\.\)/u)
})

it('the operations that start Godot refuse a checkout setup never imported, unless the gate runs no Godot step', async () => {
  const f = checkoutWith('PNG', false)
  for (const [name, input] of [
    ['verify', {}],
    ['test', {}],
  ] as const)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    expect([name, refuses((await execute(name, input, f.ws.root)).error)]).toEqual([name, true])
  // A staged commit of files Godot never reads runs no engine step, so it needs no setup.
  f.write('NOTES.md', '# Notes\n')
  Bun.spawnSync(['git', 'add', 'NOTES.md'], { cwd: f.ws.root })
  const staged = await execute('verify', { staged: true }, f.ws.root)
  expect(staged.error?.code).not.toBe('SETUP_REQUIRED')
})

it('merge check refuses a worktree setup never imported before it runs the gate or merges', async () => {
  const r = repos()
  rmSync(join(r.wt, '.godot'), { recursive: true })
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  expect(refuses((await merge(r)).error)).toBe(true)
  expect(gateRuns(r)).toEqual([])
})

/**
 * A stand-in Godot import: like Godot, it skips a source whose .import file says valid=false and
 * fails to load it; with FAKE_INVALIDATE set it writes that .import file so, as a pointer's import
 * does, and fails.
 * @param root - The root folder.
 * @returns A stand-in Godot import.
 */
function fakeImporter(root: string): string {
  const path = join(root, '.tmp/godot')
  mkdirSync(join(root, '.tmp'), { recursive: true })
  writeFileSync(
    path,
    `#!/bin/sh
case "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac
while [ $# -gt 0 ]; do [ "$1" = --path ] && project=$2; shift; done
if [ -n "$FAKE_INVALIDATE" ]; then printf '%s' '${invalidated}' > "$project/icon.png.import"; fi
if grep -q '^valid=false' "$project/icon.png.import"; then echo 'ERROR: Failed loading resource: res://icon.png.'; exit 0; fi
mkdir -p "$project/.godot"
exit 0
`,
  )
  chmodSync(path, 0o755)
  return path
}

/**
 * A checkout setup has yet to import, and a context importing it with fakeImporter.
 * @param extra - The extra.
 * @returns A checkout setup has yet to import, and a context importing it with fakeImporter.
 */
function importContext(extra: Readonly<Record<string, string>> = {}) {
  const f = checkoutWith('PNG', false)
  const godot = fakeImporter(f.ws.root)
  const job = new Job(f.ws, 'fixture', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  return {
    f,
    ctx: {
      ws: f.ws,
      env: { ...ownEnv(), GODOT: godot, ENGINE_RUNTIME_JOB_DIR: job.directory, ...extra },
      signal: new AbortController().signal,
      job,
    },
  }
}

inNamespace(
  'an import puts back the .import files an earlier failed import invalidated',
  async () => {
    const { f, ctx } = importContext()
    f.write('icon.png.import', invalidated)
    expect(await importProject(ctx)).toMatchObject({ imported: true })
    expect(readFileSync(join(f.ws.root, 'icon.png.import'), 'utf8')).toBe(imported)
  },
  60_000,
)

inNamespace(
  'a failed import leaves no .import file it invalidated behind',
  async () => {
    const { f, ctx } = importContext({ FAKE_INVALIDATE: '1' })
    await expect(importProject(ctx)).rejects.toMatchObject({ code: 'IMPORT_FAILED' })
    expect(f.changes()).toEqual([''])
  },
  60_000,
)
