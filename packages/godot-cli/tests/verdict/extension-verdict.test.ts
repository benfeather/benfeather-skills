// A project's own operation reports its cases through godot-cli/extension and stands or fails on
// their verdict, as godot-cli's own runs do.
import { afterEach, expect, it } from 'vitest'

import { execute, operations } from '../../src/core/operations.ts'
import { define, requireVerdict, z, type Case } from '../../src/extension.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  operations.delete('level sweep')
  for (const f of fixtures.splice(0)) f.close()
})

/**
 * A project sweep over `levels`, each failing when its name is in `broken`.
 * @param broken - The broken.
 */
function defineSweep(broken: readonly string[]): void {
  define({
    name: 'level sweep',
    description: 'Project fixture: load each level.',
    schema: z.object({ levels: z.array(z.string()) }).strict(),
    handler: (_ctx, input: Readonly<{ levels: readonly string[] }>) => {
      const cases = input.levels.map((level): Case =>
        broken.includes(level)
          ? { name: level, ok: false, failure: { point: 'fell through the floor', at: '3.1 s' } }
          : { name: level, ok: true },
      )
      return requireVerdict({ noun: 'level', cases }, 'LEVELS_FAILED')
    },
  })
}

it("a project operation's cases give its verdict: passed, failed, or nothing ran", async () => {
  const f = fixture()
  fixtures.push(f)
  defineSweep(['crypt'])
  const passed = await execute('level sweep', { levels: ['hub', 'arena'] }, f.ws.root)
  expect(passed.data).toMatchObject({ outcome: 'passed' })
  const failed = await execute('level sweep', { levels: ['hub', 'crypt'] }, f.ws.root)
  expect(failed.error?.code).toBe('LEVELS_FAILED')
  expect(failed.error?.message).toContain('FAIL crypt: fell through the floor, at 3.1 s')
  const empty = await execute('level sweep', { levels: [] }, f.ws.root)
  expect(empty.error?.message).toMatch(/^nothing ran/u)
})
