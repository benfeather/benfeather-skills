// An admitted process's command line, environment and memory cap: what the spawner runs, and what
// a tool that starts a long-lived process of its own (an editor, a GUI) starts, so every engine
// process runs under the cap its admission's engines declared.

import { admissionVariable } from './admission-record.ts'
import { heldEntry } from './admission-scope.ts'
import type { Admission, Engine, Env } from './admission-types.ts'
import { memoryScope, type MemoryFloor, type MemoryLimit } from './memory.ts'

/**
 * How an admitted process runs: environment extra to its admission's; `wrap`, what the command runs
 * inside within its memory scope (godot-dev's private network); and `wrapper`, a command that may
 * start several engines itself (render run's), which runs under no cap: its admission's claim
 * counts against the budget, and each engine it starts through a tool is admitted, and capped,
 * inside it.
 */
export type CommandOptions = Readonly<{
  env?: Env | undefined
  wrap?: ((command: readonly string[]) => readonly string[]) | undefined
  wrapper?: boolean | undefined
}>

/**
 * An admitted process: its command, in its memory scope; its environment; its cap; and its
 * admission's machine's reading of available memory, which the cap's floor is checked against.
 */
export type AdmittedCommand = Readonly<{
  command: string[]
  env: Env
  memory: MemoryLimit | undefined
  available: () => number
}>

/**
 * The cap of a process running `engines`: each held to the largest engine's limit, all to their
 * sum, claiming their claims; undefined for none, or when one has no cap (its tool's setting is
 * 0).
 * @param engines - The engines the process runs.
 * @param names - The tool that owns the cap, and the floor runs fail under.
 * @returns The cap, or undefined.
 */
function capOf(
  engines: readonly Engine[],
  names: Readonly<{ owner: string; floor: MemoryFloor }>,
): MemoryLimit | undefined {
  const [first] = engines
  if (first === undefined) return undefined
  const limits = engines.map(({ memory }) => memory.limitBytes)
  if (!limits.every((limit) => limit !== undefined)) return undefined
  return {
    processBytes: Math.max(...limits),
    totalBytes: limits.reduce((sum, limit) => sum + limit, 0),
    claimBytes: engines.reduce((sum, { memory }) => sum + memory.claimBytes, 0),
    setting: first.memory.setting,
    owner: names.owner,
    floor: names.floor,
  }
}

/**
 * `command` as it runs inside `held`: in `held`'s environment with `options.env` on top, its
 * admission kept, so the processes it starts admit inside `held`; wrapped in a systemd scope capped
 * by `held`'s engines (where systemd gives one), and that cap, for the watchdog; no cap for a
 * wrapper.
 *
 * @throws ToolError INVALID_ARGUMENT for an admission whose launch has ended.
 * @param held - The admission the command runs inside.
 * @param command - The command.
 * @param options - More environment, and how to wrap the command.
 * @returns The command line, its environment and its cap.
 */
export function admittedCommand(
  held: Admission,
  command: readonly string[],
  options: CommandOptions = {},
): AdmittedCommand {
  const { caller, engines } = heldEntry(held)
  const env = { ...held.env, ...options.env, [admissionVariable]: held.env[admissionVariable] }
  const memory = options.wrapper === true ? undefined : capOf(engines, caller)
  const inner = options.wrap === undefined ? command : options.wrap(command)
  return {
    command: memoryScope(inner, memory, env),
    env,
    memory,
    available: caller.machine.memory.available,
  }
}
