// scenario run, test and export, queued for an engine slot or engine memory, leave their checkout to
// the gate, then play or build the checkout as the gate left it, holding its lease again.
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, describe, expect, vi } from 'vitest'

import { holdAdmission, slotsEngine, type Held } from '../support/admissions.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { inIsolation, poll, useFixtures } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

const fixture = useFixtures()
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

type Fixture = ReturnType<typeof fixture>

const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
const named = (name: string) => `[application]\nconfig/name="${name}"\n`

// Notes each launch in $QUEUE_MARK (its project's name, who holds the checkout, its arguments), then
// exports, passes a scenario's copy, or does as the fake engine beside it.
const engineScript = `#!/bin/sh
case "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac
all="$*"; project=
while [ $# -gt 0 ]; do
  [ "$1" = --path ] && project=$2
  last=$1
  shift
done
{ grep config/name "$project/project.godot"; grep -o '"command": *"[^"]*"' "$QUEUE_LEASE/owner.json"; echo "$all"; } >> "$QUEUE_MARK"
case "$all" in
  *--export-*) printf build > "$last" ;;
  *drive.gd*) echo 'Scenario: 1 checks, 0 failures' ;;
  *) set -f; IFS=' '; exec "\${0%/*}/godot" $all ;;
esac
`

/**
 * A project with a scenario, a GUT test and an export preset, played by the engine above.
 * @returns The project, and the file its engine notes each launch in.
 */
function project(): { f: Fixture; mark: string } {
  const f = fixture({
    'project.godot': named('before'),
    'export_presets.cfg': '[preset.0]\nname="Linux"\nplatform="Linux"\n',
    'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
    'tests/a.gd': 'extends Node\n',
    'tests/first_test.gd': 'extends GutTest\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': JSON.stringify({ solo: recipe }),
  })
  fakeEngine(f.ws.root)
  f.write('.tmp/noting-godot', engineScript)
  const engine = join(f.ws.root, '.tmp/noting-godot')
  chmodSync(engine, 0o755)
  const mark = join(f.ws.root, '.tmp/launches')
  vi.stubEnv('GODOT', engine)
  vi.stubEnv('QUEUE_MARK', mark)
  vi.stubEnv('QUEUE_LEASE', join(f.ws.state, 'locks/workspace'))
  return { f, mark }
}

const gib = 2 ** 30

/** What a run queues for: how another run holds all of it, and what the run says as it waits. */
const queues = [
  {
    queue: 'an engine slot',
    notice: /for 1 of the 1 engine slots/u,
    hold: (f: Fixture): Promise<Held> => {
      vi.stubEnv('ENGINE_RUNTIME_SLOTS', '1')
      return holdAdmission(f.ws, { operation: 'bake', engines: slotsEngine(1) })
    },
  },
  {
    queue: 'engine memory',
    notice: /GB of the machine's 8 GB engine memory/u,
    hold: (f: Fixture): Promise<Held> => {
      vi.stubEnv('ENGINE_RUNTIME_SLOTS', '4')
      vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '8')
      const memory = { claimBytes: 8 * gib, limitBytes: undefined, setting: 'the test' }
      return holdAdmission(f.ws, { operation: 'bake', engines: [{ render: 'headless', memory }] })
    },
  },
]

/** Each command: its input, what changes in the checkout as it waits, and what then shows that. */
const commands = [
  {
    command: 'scenario run',
    input: { names: ['solo'] },
    change: (f: Fixture) => {
      f.write(
        'tests/scenarios/recipes.json',
        `${JSON.stringify({ solo: { ...recipe, args: ['--added-recipe-option'] } }, null, 2)}\n`,
      )
    },
    launched: '--added-recipe-option',
  },
  {
    command: 'test',
    input: {},
    change: (f: Fixture) => {
      f.write('tests/second_test.gd', 'extends GutTest\n')
    },
    launched: 'second_test.gd',
  },
  {
    command: 'export',
    input: {},
    change: (f: Fixture) => {
      const presets = '[preset.0]\nname="Added"\nplatform="Linux"\n'
      f.write('export_presets.cfg', presets)
      git(f.ws.root, ['commit', '--quiet', '--all', '--message', 'Rename the preset'])
    },
    launched: '--export-debug Added',
  },
]

describe.each(queues)('queued for $queue', ({ notice, hold }) => {
  /**
   * Starts `command` while another run holds what it queues for, and resolves once it waits.
   * @param f - The project.
   * @param command - The command.
   * @param input - Its input.
   * @returns The run, in a box so it is not awaited, and what it waits behind.
   */
  async function queued(f: Fixture, command: string, input: object) {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const other = await hold(f)
    const running = execute(command, input, f.ws.root)
    await poll(() => said.mock.calls.some(([line]) => notice.test(String(line))), 20_000)
    return { running, other }
  }

  inIsolation.each(commands)(
    '$command leaves the checkout free for a verify, then reads the tree as it is after the wait',
    async ({ command, input, change, launched }) => {
      const { f, mark } = project()
      const { running, other } = await queued(f, command, input)
      try {
        f.write('project.godot', named('after'))
        change(f)
        const gateInput = { files: ['README.md'], noGodot: true, wait: 0 }
        const gate = await execute('verify', gateInput, f.ws.root)
        expect(gate.error).toBeNull()
        expect(existsSync(mark)).toBe(false)
      } finally {
        await other.release()
      }
      expect((await running).error).toBeNull()
      const launches = readFileSync(mark, 'utf8')
      expect(launches).toContain(launched)
      expect(launches).toContain('config/name="after"')
      expect(launches).not.toContain('config/name="before"')
      // Every launch ran with the lease held again, by the command itself.
      const holders = launches.match(/"command": *"[^"]*"/gu) ?? []
      expect(holders.length).toBeGreaterThan(0)
      expect(holders.every((line) => line.endsWith(`"${command}"`))).toBe(true)
    },
  )

  inIsolation(
    'test --changed whose change is committed as it waits starts no Godot, saying nothing changed',
    async () => {
      const { f, mark } = project()
      f.write('tests/first_test.gd', 'extends GutTest\n\nfunc test_one():\n\tpass\n')
      const { running, other } = await queued(f, 'test', { changed: true })
      git(f.ws.root, ['commit', '--quiet', '--all', '--message', 'The change'])
      await other.release()
      expect((await running).data).toMatchObject({ verdict: { outcome: 'nothing ran' } })
      expect(existsSync(mark)).toBe(false)
    },
  )
})
