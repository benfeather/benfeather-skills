import { availableParallelism, hostname, loadavg } from 'node:os'

import { spawnExec } from './exec.ts'
import { askedGraderFor, GRADER_TIMEOUT_MS } from './harnesses/all.ts'
import type { RecordedContext } from './run-fixture.ts'
import { bubblewrapSeal } from './seal.ts'

/** This machine: its commands, clock, environment and load, the seal it can put on an agent, and who answers asked checks. */
export const machine: RecordedContext = {
  exec: spawnExec,
  now: () => new Date(),
  parentEnv: Bun.env,
  graderTimeoutMs: GRADER_TIMEOUT_MS,
  askedGraderFor,
  seal: bubblewrapSeal(process.platform),
  host: () => ({ name: hostname(), cores: availableParallelism(), load: loadavg() }),
}
