import '../../src/registry.ts'
import { afterEach, expect, it } from 'vitest'

import { checkOptions } from '../../src/checks/options.ts'
import { execute } from '../../src/core/operations.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

// A game whose main.gd parses --seed, --skip-to, --port and --driver, as the game's does, and a profile that
// enables the check with one scenario allowed to pass --stop.
function game(files: Readonly<Record<string, string>> = {}) {
  const f = fixture({
    'game/main.gd': [
      'extends Node',
      'func _ready() -> void:',
      '\tvar seeded := "--seed" in OS.get_cmdline_user_args()',
      '\tvar skipped := "--skip-to" in OS.get_cmdline_user_args()',
      '\tvar port := "--port" in OS.get_cmdline_user_args()',
      '\tvar driver := "--driver" in OS.get_cmdline_user_args()',
      '',
    ].join('\n'),
    'tests/scenarios/recipes.json': '{}',
    ...files,
  })
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
      options: { allowed: { 'tests/scenarios/upload.gd': ['--stop'] } },
    }),
  )
  fixtures.push(f)
  return f
}
const lines = (...text: readonly string[]) => `${text.join('\n')}\n`

it('known options in headers, recipes, fences and spans pass', () => {
  const f = game({
    'tests/scenarios/a.gd': lines(
      '## Plays a.',
      '##',
      '##   tools/helpers/two_copies.sh tests/scenarios/a.gd --port N --seed 1 \\',
      '##       --skip-to night',
      '##   godot-dev scenario run a --port N --seed 1 -- --skip-to night',
      '## run_scenarios.sh: --alone --seed 1',
      'extends Node',
    ),
    'docs/testing/a.md': lines(
      '# A',
      '',
      '```sh',
      'tools/helpers/godot.sh --headless --path . -- --seed 2',
      'godot-dev engine run -- --headless --path . -s res://x.gd -- --seed 2',
      '```',
      '',
      'Pass `--skip-to night`, or `--headless` to Godot.',
    ),
  })
  expect(checkOptions(f.ws)).toEqual([])
})
it('a dropped option in a continued header line fails with its file and line', () => {
  const f = game({
    'tests/scenarios/a.gd': lines(
      '## Plays a.',
      '##   tools/helpers/two_copies.sh tests/scenarios/a.gd --seed 1 \\',
      '##       --stop 4',
      'extends Node',
    ),
  })
  expect(checkOptions(f.ws)).toEqual([
    'tests/scenarios/a.gd:2: --stop is parsed by no script: tools/helpers/two_copies.sh tests/scenarios/a.gd --seed 1        --stop 4',
  ])
})
it('a dropped option in a run_scenarios.sh header line fails', () => {
  const f = game({
    'tests/scenarios/a.gd': lines('## run_scenarios.sh: --seed 1 --stop 2', 'extends Node'),
  })
  expect(checkOptions(f.ws)[0]).toContain('tests/scenarios/a.gd:1: --stop is parsed by no script')
})
it('a dropped option in a scenario recipe fails at the recipe', () => {
  const f = game({
    'tests/scenarios/recipes.json': JSON.stringify(
      { a: { script: 'tests/scenarios/a.gd', args: ['--seed', '1', '--stop', '2'] } },
      null,
      2,
    ),
    'tests/scenarios/a.gd': 'extends Node\n',
  })
  expect(checkOptions(f.ws)).toEqual([
    'tests/scenarios/recipes.json:2: --stop is parsed by no script: a: --seed 1 --stop 2',
  ])
})
it('a dropped option in a doc span fails, old and new command forms alike', () => {
  const f = game({
    'docs/testing/a.md': lines(
      '# A',
      '',
      'Run `tools/helpers/play.sh --copies 2 --stop 3`.',
      'Run `godot-dev play --copies 2 -- --stop 3`.',
      'Run `godot-dev scenario run a -- --stop 3`.',
      'Run `tools/helpers/run_scenarios.sh a -- --stop 3`.',
    ),
  })
  expect(checkOptions(f.ws).map((p) => p.split(': --')[0])).toEqual([
    'docs/testing/a.md:3',
    'docs/testing/a.md:4',
    'docs/testing/a.md:5',
    'docs/testing/a.md:6',
  ])
})
it('the innermost command of nested wrappers gives the game options', () => {
  const f = game({
    'docs/testing/a.md': lines(
      '```sh',
      'godot-dev render run --mode gpu -- godot-dev network run -- godot-dev engine run -- \\',
      '  --path . -s res://drive.gd -- --driver res://x.gd --seed 1 --stop 2',
      'godot-dev network run -- godot --headless --path . -s res://drive.gd -- --stop 2',
      '```',
    ),
  })
  expect(checkOptions(f.ws).map((p) => p.split(': --')[0])).toEqual([
    'docs/testing/a.md:2',
    'docs/testing/a.md:4',
  ])
})
it('options of the toolkit, the helpers and the engine pass', () => {
  const f = game({
    'docs/testing/a.md': lines(
      '```sh',
      'tools/helpers/run_scenarios.sh --port 7000 a -- --seed 3',
      'tools/helpers/offscreen.sh --gpu godot --headless --path . --resolution 800x600',
      'tools/helpers/play.sh --copies 2 --port 7000 --seed 1',
      'godot-dev scenario run a --repeat 2 --render gpu --out .tmp/x',
      'godot-dev engine run --timeout 60 -- --headless --path . --resolution 800x600',
      '```',
    ),
  })
  expect(checkOptions(f.ws)).toEqual([])
})
it('a game option placed before the toolkit command separator is still checked', () => {
  const f = game({
    'tests/scenarios/a.gd': lines(
      '##   godot-dev scenario run tests/scenarios/a.gd --port 25650 \\',
      '##       --seed 1 --stop 4',
      'extends Node',
    ),
  })
  expect(checkOptions(f.ws)[0]).toContain('tests/scenarios/a.gd:1: --stop is parsed by no script')
})
it('an allowed scenario passes wherever its command is written', () => {
  const f = game({
    'tests/scenarios/recipes.json': JSON.stringify({
      upload: { script: 'tests/scenarios/upload.gd', args: ['--stop', '4'] },
    }),
    'tests/scenarios/upload.gd': lines('## run_scenarios.sh: --seed 1 --stop 4', 'extends Node'),
    'docs/testing/a.md': lines(
      '`godot-dev scenario run upload -- --stop 5` and',
      '`tools/helpers/two_copies.sh tests/scenarios/upload.gd --stop 4`',
    ),
  })
  expect(checkOptions(f.ws)).toEqual([])
})
it('a comment after the code and documents outside the globs are not read', () => {
  const f = game({
    'tests/scenarios/a.gd': lines('extends Node', 'var a := 1', '## run_scenarios.sh: --stop 2'),
    'notes.md': '`godot-dev play -- --stop 2`\n',
  })
  expect(checkOptions(f.ws)).toEqual([])
  f.write(
    'godot-dev.json',
    JSON.stringify({
      version: 1,
      devShell: 'none',
      options: { documents: ['**/*.md', '!docs/issues/**'] },
    }),
  )
  f.write('docs/issues/mrp.md', '`godot -s mrp.gd -- --no-probe`\n')
  expect(checkOptions(f.ws)).toEqual([
    'notes.md:1: --stop is parsed by no script: godot-dev play -- --stop 2',
  ])
})
it('the operation fails naming each offending command and the fix', async () => {
  const f = game({ 'docs/a.md': '`godot-dev play -- --stop 2`\n' })
  const result = await execute('check options', {}, f.ws.root)
  expect(result.ok).toBe(false)
  expect(result.error?.code).toBe('OPTIONS_FAILED')
  expect(result.error?.message).toContain('options.allowed')
  expect(result.error?.details).toEqual([
    'docs/a.md:1: --stop is parsed by no script: godot-dev play -- --stop 2',
  ])
})

it('a scenario run command that repeats its recipe after -- fails; an override passes', () => {
  const f = game({
    'tests/scenarios/b.gd': lines('## Plays b.', 'extends Node'),
    'tests/scenarios/recipes.json': JSON.stringify({
      b: {
        script: 'tests/scenarios/b.gd',
        args: ['--seed', '1', '--skip-to', 'night'],
        alone: false,
        early: 0,
        late: null,
        lateWait: 120,
      },
    }),
    'docs/testing/b.md': lines(
      '# B',
      '',
      '- Repeats: `godot-dev scenario run b -- --skip-to night`.',
      '- Overrides: `godot-dev scenario run b --seed 3 -- --skip-to dusk`.',
    ),
  })
  expect(checkOptions(f.ws)).toEqual([
    'docs/testing/b.md:3: the recipe already passes --skip-to night; drop it after --: godot-dev scenario run b -- --skip-to night',
  ])
})

it("a flag before -- counts as the operation's only where its parser takes it, --no- forms too", () => {
  const f = game({
    'docs/testing/a.md': lines(
      '`godot-dev scenario run a --no-shots --seed 2 --out .tmp/x`',
      '`godot-dev scenario run a --no-fresh`',
    ),
  })
  expect(checkOptions(f.ws)).toEqual([
    'docs/testing/a.md:2: --no-fresh is parsed by no script: godot-dev scenario run a --no-fresh',
  ])
})
