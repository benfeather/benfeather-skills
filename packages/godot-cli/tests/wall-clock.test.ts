import { afterEach, expect, test } from 'vitest'

import { assertGameClock, inFolders, unmarkedReads } from '../src/operations/wall-clock.ts'
import { fixture } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

test('the folders hold their paths, a ! entry leaving its own out', () => {
  const folders = ['entities', 'tests', '!tests/scenarios']
  expect(inFolders('entities/player/player.gd', folders)).toBe(true)
  expect(inFolders('tests/aim_checks.gd', folders)).toBe(true)
  expect(inFolders('tests/scenarios/hive.gd', folders)).toBe(false)
  expect(inFolders('entitiesx/a.gd', folders)).toBe(false)
  expect(inFolders('tools/a.gd', folders)).toBe(false)
})

test('a wall-clock read needs a Real time mark on its line or earlier in its function', () => {
  // Lines 4 and 5 read unmarked, and so does 28: the mark above it was build()'s.
  const source = [
    'var _shot_msec: int = 0',
    '',
    'func fire() -> void:',
    '\t_shot_msec = Time.get_ticks_msec()',
    '\tOS.delay_msec(10)',
    '',
    '',
    'func ping() -> void:',
    '\tsend(Time.get_ticks_msec())  # Real time: a round trip.',
    '',
    '',
    '## Real time: measures the bake.',
    'func bake() -> void:',
    '\tvar started := Time.get_ticks_usec()',
    '',
    '',
    'func build(',
    '\tseed_value: int,',
    ') -> void:',
    '\t# Real time: measures the build.',
    '\tvar started := Time.get_ticks_usec()',
    '\tprint(Time.get_ticks_usec() - started)',
    '',
    '',
    'func later() -> void:',
    '\t# Time.get_ticks_msec() in a comment is no read.',
    '\tvar now := GameClock.get_ticks_msec()  # not Time.get_ticks_msec()',
    '\tvar unix := Time.get_unix_time_from_system()',
  ].join('\n')
  expect(unmarkedReads(source)).toEqual([4, 5, 28])
})

test("the lint fails the profile's folders' unmarked reads, and only theirs", () => {
  const read = 'func f() -> void:\n\tvar t := Time.get_ticks_msec()\n'
  const f = fixture({
    'project.godot': '[application]\n',
    'godot-dev.json': JSON.stringify({ policies: { wallClock: ['game', '!game/tools'] } }),
    'game/a.gd': read,
    'game/tools/b.gd': read,
    'other/c.gd': read,
  })
  cleanup.push(f.close)
  const paths = ['game/a.gd', 'game/tools/b.gd', 'other/c.gd']
  expect(() => {
    assertGameClock(f.ws, paths)
  }).toThrow(/1 wall-clock reads/u)
  expect(() => {
    assertGameClock(f.ws, paths.slice(1))
  }).not.toThrow()
})
