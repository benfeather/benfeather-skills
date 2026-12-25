import { basename } from 'node:path'

import { type ConditionChoice, withCondition } from './build-condition.ts'
import { EFFORTS, oneOf, TIERS } from './cli-options.ts'
import { EvalsError } from './evals-error.ts'
import type { Harness } from './harness.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import type { PilotRunsRequest } from './pilot-runs.ts'
import { type RecordedContext, runFixture } from './run-fixture.ts'

/** Where a pilot's new runs go, and what making them reaches. */
export interface RunMaking {
  readonly fixture: Fixture
  readonly runsDir: string
  readonly context: RecordedContext
  /** Finds a harness by name, throwing when there is none. */
  readonly harnessNamed: (name: string) => Harness
  /** Told how each run ended, a line at a time. */
  readonly notify: (line: string) => void
}

/**
 * Names a condition as its runs will record it, without building it.
 *
 * @param choice - The condition and the skills planted in it.
 * @returns The name.
 */
export function recordedName(choice: ConditionChoice): string {
  const { condition, as, plant } = choice
  return [as ?? basename(condition), ...plant.map((skill) => basename(skill))].join('+')
}

/**
 * Makes a pilot's missing runs one after another, on the model of the recorded ones they join, or
 * else by default on Claude Code's standard tier at medium effort, as `run` does.
 *
 * @param choice - The condition, which is built once for all of them.
 * @param making - Where they go and what making them reaches.
 * @returns The maker. It throws EvalsError `many-cohorts`, before any run, when the recorded runs'
 *   tier has moved to another model, and `bad-run` when a run's agent failed or was cut off, as on
 *   a usage limit, so that no more is spent.
 */
export function runMaker(choice: ConditionChoice, making: RunMaking): PilotRunsRequest['makeRuns'] {
  const { fixture, runsDir, context, harnessNamed, notify } = making
  return async (count, like) => {
    const harness = harnessNamed(like.harness ?? 'claude')
    const tier = oneOf('tier', like.tier ?? 'standard', TIERS)
    const effort = oneOf('effort', like.effort ?? 'medium', EFFORTS)
    const model = harness.models[tier]
    if (like.model !== undefined && like.model !== model) {
      throw new EvalsError(
        'many-cohorts',
        `the recorded runs are of ${like.model}, and new ones would be of ${model}: pilot in another runs folder, or ask for no more than are recorded`,
      )
    }
    await withCondition(choice, (condition) =>
      inSequence(Array.from({ length: count }), async () => {
        const request = { fixture, condition, harness, tier, effort, runsDir }
        const { dir, run, ending } = await runFixture(request, context)
        notify(`${dir}: ${ending.text}`)
        if (run.record.sealRefusal !== null) notify(`not sealed: ${run.record.sealRefusal}`)
        if (!ending.ok) {
          throw new EvalsError(
            'bad-run',
            `${dir} ended ${ending.text}, exit ${run.record.exitCode}, so no more runs were made: delete it if the harness failed rather than the agent, then pilot again`,
          )
        }
      }),
    )
  }
}
