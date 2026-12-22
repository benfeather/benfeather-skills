// A checkout whose scenarios a stand-in engine plays, telling a test which played at once and with
// what: each play logs its start, its end, and the user:// folder and port it was given.

import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { vi } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import type { useFixtures } from './fixtures.ts'

const recipe = { script: 'tests/a.gd', alone: true, early: 0, late: null, lateWait: 1 }

/** A finished run, as far as the tests read it. */
const result = z.object({
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  data: z
    .object({
      runs: z.array(
        z.object({
          name: z.string(),
          note: z.string().optional(),
          copies: z.array(z.object({ log: z.string() })),
        }),
      ),
    })
    .nullish(),
})

/**
 * What the stand-in's shell script can call, `$name` being its play: say LINE, and started N, which
 * waits until N plays have started since the run began.
 * @param file - Where the plays log.
 * @returns The script's start.
 */
const shell = (file: string): string => `
name=$(echo "$*" | sed -n 's/.*--play \\([a-z]*\\).*/\\1/p')
port=$(echo "$*" | sed -n 's/.*--port \\([0-9]*\\).*/\\1/p')
say() { echo "$1 $name" >> ${file}; }
started() { while [ "$(grep -c '^start' ${file})" -lt "$1" ]; do sleep 0.05; done; }
trap 'say end' EXIT
say start
echo "with $name \${XDG_DATA_HOME:-$HOME} $port" >> ${file}
`

/** A run of a stand-in's scenarios, and what its plays logged. */
export type SideBySideRun = Readonly<{
  f: ReturnType<ReturnType<typeof useFixtures>>
  /** Plays every scenario, with `input` added to the run's. */
  run: (input?: object, signal?: AbortSignal) => Promise<z.infer<typeof result>>
  /** The plays' starts and ends, in the order they came. */
  order: () => string[]
  /** The user:// folder and port of each play. */
  given: () => { name?: string | undefined; data?: string | undefined; port?: string | undefined }[]
  /** The most plays under way at once. */
  atOnce: () => number
  hasStarted: (name: string) => boolean
}>

/**
 * A checkout with a scenario for each of `names`, whose stand-in engine runs `script` for each
 * play, then prints a passing tally.
 * @param setup - Makes the fixture.
 * @param names - The scenarios, each a lower-case word, with what its recipe adds.
 * @param script - The stand-in's shell script, which may call the functions above.
 * @returns The run, and what its plays logged.
 */
export function sideBySideRun(
  setup: ReturnType<typeof useFixtures>,
  names: Readonly<Record<string, object>>,
  script: string,
): SideBySideRun {
  const recipes = Object.fromEntries(
    Object.entries(names).map(([name, own]) => [
      name,
      { ...recipe, args: ['--play', name], ...own },
    ]),
  )
  const f = setup({
    'project.godot': '[application]\n',
    'tests/a.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': JSON.stringify(recipes),
  })
  const file = join(f.ws.root, '.tmp/plays')
  f.write('.tmp/plays', '')
  f.write(
    '.tmp/godot',
    `#!/bin/sh\n${shell(file)}\n${script}\necho "Scenario: 1 checks, 0 failures"\n`,
  )
  chmodSync(join(f.ws.root, '.tmp/godot'), 0o755)
  vi.stubEnv('GODOT', join(f.ws.root, '.tmp/godot'))
  vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '64')
  const lines = () => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean)
  return {
    f,
    run: async (input: object = {}, signal?: AbortSignal) =>
      result.parse(
        await execute(
          'scenario run',
          { names: Object.keys(names), ...input },
          f.ws.root,
          ...(signal === undefined ? [] : [{ signal }]),
        ),
      ),
    order: () => lines().filter((line) => !line.startsWith('with')),
    given: () =>
      lines()
        .filter((line) => line.startsWith('with'))
        .map((line) => line.split(' '))
        .map(([, name, data, port]) => ({ name, data, port })),
    atOnce: () => {
      let now = 0
      return Math.max(
        0,
        ...lines().map((line) => {
          if (line.startsWith('start')) now += 1
          if (line.startsWith('end')) now -= 1
          return now
        }),
      )
    },
    hasStarted: (name: string) => lines().includes(`start ${name}`),
  }
}
