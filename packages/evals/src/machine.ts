import { spawnExec } from './exec.ts'
import type { RunContext } from './run-agent.ts'
import { bubblewrapSeal, type Seal } from './seal.ts'
import { sandboxExecSeal } from './seal-macos.ts'

/**
 * Picks how an operating system seals an agent.
 *
 * @param platform - The operating system.
 * @returns Its seal, which refuses where there is none.
 */
export function sealFor(platform: NodeJS.Platform): Seal {
  return platform === 'darwin' ? sandboxExecSeal : bubblewrapSeal(platform)
}

/** This machine: its commands, clock and environment, and the seal it can put on an agent. */
export const machine: RunContext = {
  exec: spawnExec,
  now: () => new Date(),
  parentEnv: Bun.env,
  seal: sealFor(process.platform),
}
