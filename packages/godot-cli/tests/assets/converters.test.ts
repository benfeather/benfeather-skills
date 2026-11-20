import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/assets/converters.ts'
import { fakeBlenderDev } from '../support/fake-blender-dev.ts'
import { fixture } from '../support/fixtures.ts'
import { inProcess, type Env } from '../support/in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function converters(configured: boolean) {
  const f = fixture({
    // Naming bpy outside an import keeps a converter in Python.
    'asset_tools/converters/echo.py':
      "import sys\n# no bpy here\nprint('converted', *sys.argv[1:], 'import bpy')\n",
    'asset_tools/converters/notes.txt': 'not a converter\n',
    'asset_tools/other.py': 'print(1)\n',
  })
  cleanup.push(f.close)
  const settings = configured ? { assets: { converters: 'asset_tools/converters' } } : {}
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', ...settings }))
  return (script: string, forward: readonly string[] = []) =>
    execute('assets run', { script, forward }, f.ws.root)
}

it('assets run takes only a Python or GDScript converter inside the configured folder', async () => {
  const unconfigured = converters(false)
  expect((await unconfigured('asset_tools/converters/echo.py')).error?.code).toBe(
    'FEATURE_NOT_CONFIGURED',
  )
  const run = converters(true)
  expect((await run('asset_tools/other.py')).error?.code).toBe('FEATURE_NOT_CONFIGURED')
  expect((await run('asset_tools/converters/notes.txt')).error?.code).toBe('INVALID_ARGUMENT')
})

it.skipIf(Bun.which('python3') === null)(
  'assets run runs a Python converter with its own arguments',
  async () => {
    const result = await converters(true)('asset_tools/converters/echo.py', ['a', 'b'])
    expect(result.ok).toBe(true)
    expect(result.data).toMatchObject({ exitCode: 0, output: 'converted a b import bpy\n' })
  },
)

function blenderConverters(present: boolean) {
  const f = fixture({
    'asset_tools/converters/bones.py':
      '"""Builds bones."""\nimport sys\n\nimport bmesh  # Blender only\n\nprint(sys.argv)\n',
    'asset_tools/converters/scene.py': 'from bpy import data\n',
  })
  cleanup.push(f.close)
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      assets: { converters: 'asset_tools/converters' },
    }),
  )
  const fake = fakeBlenderDev(join(f.ws.root, '.tmp'), present)
  return {
    fake,
    root: f.ws.root,
    run: (script: string, forward: readonly string[] = [], env: Env = {}) =>
      inProcess(f.ws.root, 'assets run', { script, forward }, { ...fake.env, ...env }),
  }
}

it('assets run runs a converter that imports bpy or bmesh through blender-dev run', async () => {
  const { fake, root, run } = blenderConverters(true)
  const result = await run('asset_tools/converters/bones.py', ['--out', 'a.glb'])
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ exitCode: 0, output: 'blended --out a.glb\n' })
  expect((await run('asset_tools/converters/scene.py')).ok).toBe(true)
  expect(fake.calls()).toEqual([
    [
      '--json',
      '--timeout',
      '600',
      'run',
      join(root, 'asset_tools/converters/bones.py'),
      '--',
      '--out',
      'a.glb',
    ],
    ['--json', '--timeout', '600', 'run', join(root, 'asset_tools/converters/scene.py'), '--'],
  ])
})

it("assets run fails with blender-dev's own error when its run fails", async () => {
  const { run } = blenderConverters(true)
  const result = await run('asset_tools/converters/bones.py', [], {
    FAKE_BLENDER_DEV_ERROR: 'MEMORY_LIMIT',
  })
  expect(result.error).toMatchObject({
    code: 'MEMORY_LIMIT',
    message: 'blender-dev run: Blender exited 1.',
    details: { output: 'Traceback\n' },
  })
})

it('assets run fails as a failed process when blender-dev exits without its result', async () => {
  const { run } = blenderConverters(true)
  const result = await run('asset_tools/converters/bones.py', [], { FAKE_BLENDER_DEV_CRASH: '1' })
  expect(result.error).toMatchObject({ code: 'PROCESS_FAILED', message: 'blender-dev exited 2' })
})

it('assets run names the blender-dev command to run when blender-dev is not on the PATH', async () => {
  const { fake, run } = blenderConverters(false)
  const result = await run('asset_tools/converters/bones.py', ['--out', 'a b.glb'])
  expect(result.error?.code).toBe('BLENDER_DEV_NOT_FOUND')
  expect(result.error?.message).toContain(
    "blender-dev run asset_tools/converters/bones.py -- --out 'a b.glb'",
  )
  expect(fake.calls()).toEqual([])
})
