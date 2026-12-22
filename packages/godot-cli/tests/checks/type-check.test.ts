import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fixture, inIsolation, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A fixture with a script and its subclass, and the stand-in engine as GODOT.
 * @returns A fixture with a script and its subclass, and the stand-in engine as GODOT.
 */
function withEngine() {
  const f = fixture({
    'project.godot': '[application]\n',
    'game/base.gd': 'class_name Base\nextends Node\n',
    'game/child.gd': 'extends Base\n',
    'fresh_cache.cfg': '',
  })
  cleanup.push(f.close)
  ownEnv()['GODOT'] = fakeEngine(f.ws.root)
  cleanup.push(() => {
    delete ownEnv()['GODOT']
  })
  return f
}

inIsolation(
  'check types compiles the scripts and their subclasses, then fails unknown members',
  async () => {
    const f = withEngine()
    const passed = await execute('check types', { files: ['game/base.gd'] }, f.ws.root)
    expect(passed.error).toBeNull()
    expect(passed.data).toMatchObject({ scripts: 2 })
    f.write('members_fail', '')
    const members = await execute('check types', { files: ['game/base.gd'] }, f.ws.root)
    expect(members.error?.code).toBe('UNKNOWN_MEMBER')
    expect(members.error?.details).toMatchObject({
      errors: ['The method "x()" is not present on the inferred type "Node".'],
    })
  },
  testLimitMs,
)

inIsolation('check types fails a script that does not compile', async () => {
  const f = withEngine()
  f.write('compile_fail', '')
  const failed = await execute('check types', { files: ['game/child.gd'] }, f.ws.root)
  expect(failed.error?.code).toBe('TYPES_FAILED')
  // With no file and line to name the error by, the output stands, the engine's exit noise left out.
  const details = z.looseObject({ output: z.string() }).parse(failed.error?.details)
  expect(details.output).toContain('SCRIPT ERROR: Parse Error: broken')
  expect(details.output).not.toContain('leaked at exit')
})

inIsolation(
  'check types compiles a draft in a folder the private project leaves out, by its own path',
  async () => {
    const f = withEngine()
    f.write('.tmp/draft/valid.gd', 'extends Node\n')
    const passed = await execute('check types', { files: ['.tmp/draft/valid.gd'] }, f.ws.root)
    expect(passed.error).toBeNull()
    expect(passed.data).toMatchObject({ scripts: 1 })
    f.write('.tmp/draft/wrong.gd', 'extends Node\n# type_error\n')
    const failed = await execute('check types', { files: ['.tmp/draft/wrong.gd'] }, f.ws.root)
    expect(failed.error?.code).toBe('TYPES_FAILED')
    // The summary names each compile error by its file and line, first.
    const error =
      '.tmp/draft/wrong.gd:5: Parse Error: Cannot assign a value of type String to variable "n" with specified type int.'
    expect(failed.error?.message).toMatch(
      new RegExp(`^1 script error: ${RegExp.escape(error)} `, 'u'),
    )
    expect(failed.error?.details).toMatchObject({ errors: [error] })
  },
  testLimitMs,
)
