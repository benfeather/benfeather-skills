import { afterEach, expect, test } from 'vitest'

import { execute } from '../src/core/operations.ts'
import '../src/operations/index.ts'
import { fakeEngine } from './fake-engine.ts'
import { fixture, isolation } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** A fixture with a script and its subclass, and the stand-in engine as GODOT. */
function withEngine() {
  const f = fixture({
    'project.godot': '[application]\n',
    'game/base.gd': 'class_name Base\nextends Node\n',
    'game/child.gd': 'extends Base\n',
    'fresh_cache.cfg': '',
  })
  cleanup.push(f.close)
  process.env['GODOT'] = fakeEngine(f.ws.root)
  cleanup.push(() => {
    delete process.env['GODOT']
  })
  return f
}

test.skipIf(!isolation)(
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
  60_000,
)

test.skipIf(!isolation)('check types fails a script that does not compile', async () => {
  const f = withEngine()
  f.write('compile_fail', '')
  const failed = await execute('check types', { files: ['game/child.gd'] }, f.ws.root)
  expect(failed.error?.code).toBe('TYPES_FAILED')
})

test.skipIf(!isolation)(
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
    const details = failed.error?.details as { output: string }
    expect(details.output).toContain(
      'Cannot assign a value of type String to variable "n" with specified type int.\n   at: GDScript::reload (res://.tmp/draft/wrong.gd:5)',
    )
  },
  60_000,
)
