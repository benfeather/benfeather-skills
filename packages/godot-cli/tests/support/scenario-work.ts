import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ScenarioWork } from '../../src/scenario/copies.ts'

/** A stand-in engine's answer to --version, which a drawn scenario asks first on macOS. */
export const answersVersion = '[ "$1" = --version ] && echo 4.7.2.stable && exit'

const made: string[] = []

/** Removes the folders of the work records made since the last call. */
export function removeWork(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
}

/**
 * A scenario worker's work record whose engine is a stand-in: it logs its arguments, then runs
 * `script` (print the host's ready line, a tally, exit). removeWork deletes its folder.
 * @param script - The script.
 * @param recipe - The recipe.
 * @param args - The arguments.
 * @returns A scenario worker's work record whose engine is a stand-in.
 */
export function work(
  script: string,
  recipe: Partial<ScenarioWork['recipe']>,
  args: readonly string[] = [],
): ScenarioWork {
  const dir = mkdtempSync(join(tmpdir(), 'scenario-worker-'))
  made.push(dir)
  const engine = join(dir, 'godot')
  writeFileSync(engine, `#!/bin/sh\necho "args: $*"\n${script}\n`)
  chmodSync(engine, 0o755)
  return {
    godotArgs: [],
    network: {
      commonArgs: ['--local'],
      hostReadyPattern: 'Hosting',
      peersFlag: '--peers',
      portFlag: '--port',
      roleEnvironment: 'ROLE',
      runner: 'drive.gd',
      manifest: 'recipes.json',
      suites: {},
      seedPattern: 'spawning \\S+ from seed (\\d+)',
      seedFlag: '--seed',
      outFlag: '--out',
      checkBudget: 120,
      shotBudget: 120,
    },
    executable: engine,
    userData: {},
    knownErrors: [],
    project: dir,
    recipe: {
      script: 'a.gd',
      args: [],
      alone: false,
      early: 0,
      late: null,
      lateWait: 5,
      covers: [],
      ...recipe,
    },
    args,
    directory: dir,
    port: 25000,
    timeout: 20,
    startup: 60,
    render: 'headless',
  }
}
