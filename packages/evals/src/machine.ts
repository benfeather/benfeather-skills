import { spawnExec } from './exec.ts'
import type { RunContext } from './run-agent.ts'
import { bubblewrapSeal } from './seal.ts'
import { sandboxExecSeal } from './seal-macos.ts'

/** This machine: its commands, clock and environment, and the seal it can put on an agent. */
export const machine: RunContext = {
  exec: spawnExec,
  now: () => new Date(),
  parentEnv: Bun.env,
  seal: process.platform === 'darwin' ? sandboxExecSeal : bubblewrapSeal(process.platform),
}
