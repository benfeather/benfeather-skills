import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { BehaviourCount, CountResult } from './behaviour-count.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import { type ReplayContext, withReplay } from './replay.ts'
import { readAccount, REFUSED } from './run-account.ts'
import type { CheckedChange } from './run-checks.ts'
import { RUN_FILES } from './run-record.ts'
import { changesOutside } from './worktree.ts'

/** What behaviours are counted in: a run as checks see it, and the skill files its agent opened. */
export interface CountedRun extends CheckedChange {
  /** The skill of each file it opened, null for a path that couldn't be resolved to one. */
  readonly activation: readonly { readonly skill: string | null }[]
}

/**
 * Tells whether a run opened a skill.
 *
 * @param run - The run.
 * @param wanted - The skill, with its source or without.
 * @returns Whether it did, or null when only an unresolved path says it may have.
 */
function openedSkill({ activation }: CountedRun, wanted: string): boolean | null {
  const opened = activation.map(({ skill }) => skill)
  if (opened.some((skill) => skill === wanted || skill?.endsWith(`:${wanted}`) === true)) {
    return true
  }
  return opened.includes(null) ? null : false
}

/**
 * Tells whether a run ran a command that matches a pattern. One its harness refused never ran.
 *
 * @param run - The run.
 * @param pattern - The regular expression.
 * @returns Whether it did.
 */
async function ranCommand({ dir }: CountedRun, pattern: string): Promise<boolean> {
  const { commands } = readAccount(await readFile(join(dir, RUN_FILES.transcript), 'utf8'))
  const matcher = new RegExp(pattern, 'u')
  return commands.some(({ command, outcome }) => outcome !== REFUSED && matcher.test(command))
}

/**
 * Counts each behaviour a fixture declares in a run, one at a time. Each count that needs the
 * run's outcome gets a clone of its own, so none sees what a check or another count left behind.
 *
 * @param fixture - The fixture whose counts to make.
 * @param run - The run.
 * @param context - Commands and the parent environment.
 * @returns Whether each happened, in the fixture's order.
 * @throws EvalsError as {@link withReplay} does.
 */
export async function countBehaviours(
  fixture: Fixture,
  run: CountedRun,
  context: ReplayContext,
): Promise<CountResult[]> {
  const happened = async (count: BehaviourCount): Promise<boolean | null> => {
    if ('openedSkill' in count) return openedSkill(run, count.openedSkill)
    if ('ranCommand' in count) return ranCommand(run, count.ranCommand)
    return withReplay(fixture, run, context, async ({ cwd, runScript }) =>
      'run' in count
        ? (await runScript(count.run)) === 0
        : changesOutside(cwd, count.changedOutside, context.exec),
    )
  }
  return inSequence(fixture.counts, async (count) => ({
    name: count.name,
    happened: await happened(count),
  }))
}
