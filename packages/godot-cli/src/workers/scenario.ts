import { join } from 'node:path'

import { atomicJson, readJson, runCancellation, ownEnv } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import { scenarioWorker, type ScenarioWork } from '../scenario/copies.ts'
import { verdictOf } from '../verdict/verdict.ts'

/**
 * Plays the work record at `file` and writes result.json beside it: the worker's side of a run.
 * Returns whether every copy passed and at least one of them checked something.
 * @param file - The file.
 * @param signal - Cancels it.
 * @returns Whether it does.
 */
export async function playWork(file: string, signal: AbortSignal): Promise<boolean> {
  const work = readJson<ScenarioWork>(file)
  try {
    const data = (await scenarioWorker(work, ownEnv(), signal)) as {
      copies: { ok: boolean; checks?: number | null }[]
    }
    const cases = data.copies.map((copy, i) => ({ name: `copy ${i + 1}`, ok: copy.ok }))
    const passed = !('error' in data) && verdictOf({ noun: 'copy', cases }).outcome === 'passed'
    // A run whose copies all passed having checked nothing checked nothing: not a pass.
    // A passed copy always has its tally (scenario/verdict.ts).
    const unchecked = passed && data.copies.every((copy) => copy.checks === 0)
    const ok = passed && !unchecked
    atomicJson(join(work.directory, 'result.json'), {
      ok,
      ...data,
      ...(unchecked ? { error: 'no check ran in any copy.' } : {}),
    })
    return ok
  } catch (error) {
    atomicJson(join(work.directory, 'result.json'), { ok: false, error: String(error) })
    return false
  }
}

if (import.meta.main) {
  const cancellation = runCancellation()
  const file = present(process.argv[2], 'the scenario work record')
  const passed = await playWork(file, cancellation.signal).finally(cancellation.stop)
  process.exitCode = Number(!passed)
}
