// What a Blender run may take of the machine: a slot of its repository's engine pool (the one
// godot-cli's runs take), a memory claim and limit, and the memory the machine must have free to
// start one; and the caller blender-cli admits its runs as.

import {
  gib,
  learnedClaimGB,
  localMachine,
  memoryLimit,
  repositoryPool,
  ToolError,
  type Caller,
  type Engine,
  type Machine,
  type MemoryFloor,
  type MemoryLimit,
  type Pool,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

/**
 * One Blender process's resident limit, in GB, when BLENDER_CLI_MEMORY_GB doesn't set one. Measured
 * on Blender 5.1.1 (the Linux workstation, November 2026), the peaks were: an empty run 0.6 GB; blendkit's
 * selftest 0.93 GB; a 1.3M-triangle sculpt reduced to 30k, unwrapped and baked at 2K (all passes,
 * Cycles on the CPU) 2.76 GB; a Cycles CPU render of four 2048 px views 4.27 GB. 8 GB is nearly
 * twice the heaviest.
 */
const defaultMemoryGB = 8

/** GUI Blender's claim, in GB, when BLENDER_CLI_GUI_MEMORY_GB doesn't set one. */
const defaultGuiMemoryGB = 12

/** The GB the machine must have available for a run to start, unless BLENDER_CLI_MEMORY_FLOOR_GB. */
const defaultFloorGB = 4

export type Env = Readonly<Record<string, string | undefined>>

/**
 * A number of GB a variable sets, or the default; INVALID_ARGUMENT for one that isn't.
 * @param env - The environment that may set it.
 * @param name - The variable.
 * @param fallback - The GB without one.
 * @returns The GB.
 */
function gbSetting(env: Env, name: string, fallback: number): number {
  const value = env[name]
  if (value === undefined || value === '') return fallback
  const gb = Number(value)
  if (!Number.isFinite(gb) || gb < 0)
    throw new ToolError('INVALID_ARGUMENT', `${name} must be a number of GB, 0 or more.`)
  return gb
}

/**
 * The repository's engine slot pool: the folder godot-cli's runs take slots of, sized by the
 * machine's slots limit (engine-runtime's config), else half the cores.
 * @param ws - The checkout, whose repository keys the pool.
 * @returns The pool.
 */
export const blenderPool = (ws: Workspace): Pool => repositoryPool(ws)

/**
 * One Blender process's memory limit: BLENDER_CLI_MEMORY_GB, else defaultMemoryGB; 0 is none.
 * @param env - The environment that may set it.
 * @returns The limit, or undefined for none.
 */
export function blenderMemory(env: Env): MemoryLimit | undefined {
  return memoryLimit(gbSetting(env, 'BLENDER_CLI_MEMORY_GB', defaultMemoryGB), 1, {
    setting: 'BLENDER_CLI_MEMORY_GB',
    owner: 'blender-cli',
  })
}

/**
 * One headless Blender process as admission claims it: held to BLENDER_CLI_MEMORY_GB, and claiming
 * the recent peak of runs like it (`peakGB`) with headroom, at most that limit; with no recent run,
 * all of the limit, or defaultMemoryGB at 0, which caps nothing.
 * @param env - The environment that may set BLENDER_CLI_MEMORY_GB.
 * @param peakGB - The recent peak of runs like it, if any.
 * @returns The engine admission claims.
 */
export function blenderEngine(env: Env, peakGB?: number): Engine {
  const limit = blenderMemory(env)
  const whole = limit?.claimBytes ?? Math.round(defaultMemoryGB * gib)
  const learned = peakGB === undefined ? whole : Math.round(learnedClaimGB(peakGB) * gib)
  return {
    render: 'headless',
    memory: {
      claimBytes: limit === undefined ? learned : Math.min(learned, limit.processBytes),
      limitBytes: limit?.processBytes,
      setting: 'BLENDER_CLI_MEMORY_GB',
    },
  }
}

/**
 * GUI Blender as admission claims it: one drawn process claiming BLENDER_CLI_GUI_MEMORY_GB (more
 * than 0), held to no cap, since a cap's kill would lose a person's unsaved work.
 *
 * @throws ToolError INVALID_ARGUMENT for a setting that is not a number of GB over 0.
 * @param env - The environment that may set BLENDER_CLI_GUI_MEMORY_GB.
 * @returns The engine admission claims.
 */
export function guiEngine(env: Env): Engine {
  const gb = gbSetting(env, 'BLENDER_CLI_GUI_MEMORY_GB', defaultGuiMemoryGB)
  if (gb === 0)
    throw new ToolError(
      'INVALID_ARGUMENT',
      'BLENDER_CLI_GUI_MEMORY_GB is what GUI Blender claims of the engine memory, so must be over 0.',
    )
  const claimBytes = Math.round(gb * gib)
  return {
    render: 'drawn',
    memory: { claimBytes, limitBytes: undefined, setting: 'BLENDER_CLI_GUI_MEMORY_GB' },
  }
}

/** How blender-cli admits a run: its environment, what stops its waits, the machine, its wait. */
export type CallerOptions = Readonly<{
  env: Env
  signal?: AbortSignal | undefined
  machine?: Machine | undefined
  waitMs?: number | undefined
}>

/**
 * Blender-cli's caller: its runs' scopes named blender-cli, its pool sized by the machine's limits
 * (blenderPool), its floor BLENDER_CLI_MEMORY_FLOOR_GB, on this machine unless `options.machine`.
 * @param options - The caller's environment, and the machine when not this one.
 * @returns The caller admission takes.
 */
export function blenderCaller(options: CallerOptions): Caller {
  const { env, signal, waitMs } = options
  return {
    env,
    signal,
    machine: options.machine ?? localMachine(),
    owner: 'blender-cli',
    floor: blenderFloor(env),
    waitMs,
  }
}

/**
 * The memory the machine must have available for a run to start.
 * @param env - The environment that may set BLENDER_CLI_MEMORY_FLOOR_GB.
 * @returns The floor and the setting that sets it.
 */
export function blenderFloor(env: Env): MemoryFloor {
  return {
    floorGB: gbSetting(env, 'BLENDER_CLI_MEMORY_FLOOR_GB', defaultFloorGB),
    setting: 'BLENDER_CLI_MEMORY_FLOOR_GB',
    advice: "blender-cli doctor names the machine's engine slots and their holders.",
  }
}

/**
 * The math libraries' thread-pool variables. Numpy's OpenMP and BLAS pools size themselves to every
 * core, so a script's numpy fights Blender's own threads and the other engine runs sharing the
 * machine: a least-squares refit took 90 s that way and 26 s on one thread.
 */
const threadVariables = ['OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS'] as const

/**
 * `env` with each thread-pool variable it leaves unset at 1, so the caller's value overrides.
 * @param env - The run's environment.
 * @returns The environment with the thread pools set.
 */
export function threadEnv(env: Env): Env {
  const defaults = Object.fromEntries(
    threadVariables.filter((name) => (env[name] ?? '') === '').map((name) => [name, '1']),
  )
  return { ...env, ...defaults }
}
