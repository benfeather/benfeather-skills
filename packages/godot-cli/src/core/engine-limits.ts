// godot-cli's settings of the machine's shared run controls (engine-runtime), from godot-cli.json: the
// repository's engine slot pool, what a Godot process may hold (engine.memoryGB) and what
// it claims of the machine's engine memory (engine.headlessClaimGB, a scenario's learned peak), the
// memory and disk floors an operation's job needs, and doctor's memory section.

import {
  assertFloorReachable,
  availableBytes,
  claimStepGB,
  type Engine,
  gib,
  gigabytes,
  learnedClaimGB,
  memoryPool,
  peakHeadroom,
  repositoryPool,
  scopeSupport,
  type MemoryFloor,
  type Pool,
  ToolError,
  type Workspace,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import { config, defaultHeadlessClaimGB, defaultMemoryFloorGB, defaultMemoryGB } from './config.ts'
import { assertDiskRoom } from './disk.ts'

/**
 * The repository's engine slot pool, sized by the machine config: Godot and Blender runs share it.
 * @param ws - The checkout.
 * @returns The repository's engine slot pool, sized by the machine config.
 */
export function godotPool(ws: Workspace): Pool {
  return repositoryPool(ws)
}

/**
 * The per-process limit in GB and where it came from: GODOT_CLI_MEMORY_GB, else the run's own need
 * (a scenario recipe's memoryGB), else engine.memoryGB.
 * @param ws - The checkout.
 * @param own - Its own.
 * @returns The per-process limit in GB and where it came from.
 */
function memorySetting(ws: Workspace, own?: number): { gb: number; source: string } {
  const forced = ownEnv()['GODOT_CLI_MEMORY_GB'] ?? ''
  if (forced !== '' && Number.isFinite(Number(forced)) && Number(forced) >= 0)
    return { gb: Number(forced), source: 'GODOT_CLI_MEMORY_GB' }
  if (own !== undefined) return { gb: own, source: "the recipe's memoryGB" }
  return { gb: config(ws).engine.memoryGB, source: 'engine.memoryGB' }
}

/**
 * The memory floor in GB and where it came from: GODOT_CLI_MEMORY_FLOOR_GB or engine.memoryFloorGB.
 * @param ws - The checkout.
 * @returns The memory floor in GB and where it came from.
 */
function memoryFloorSetting(ws: Workspace): { gb: number; source: string } {
  const forced = ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] ?? ''
  if (forced !== '' && Number.isFinite(Number(forced)) && Number(forced) >= 0)
    return { gb: Number(forced), source: 'GODOT_CLI_MEMORY_FLOOR_GB in the environment' }
  return { gb: config(ws).engine.memoryFloorGB, source: 'engine.memoryFloorGB in godot-cli.json' }
}

/**
 * The memory floor an engine run needs available to start, as admission's floor wait takes it.
 * @param ws - The checkout.
 * @returns The memory floor an engine run needs available to start, as admission's floor wait takes
 *   it.
 */
export function memoryFloor(ws: Workspace): MemoryFloor {
  const { gb, source } = memoryFloorSetting(ws)
  return {
    floorGB: gb,
    setting: source,
    advice: "godot-cli doctor names the machine's engine slots and their holders.",
  }
}

/**
 * What an engine process claims of the machine's engine memory, the use it is expected to reach:
 * `headless`, engine.headlessClaimGB; `drawn`, its whole limit; or a scenario's recent `peakGB`
 * with headroom.
 */
export type ClaimBasis = 'headless' | 'drawn' | Readonly<{ peakGB: number }>

/**
 * A claim's GB a process; undefined for the whole limit.
 * @param ws - The checkout.
 * @param claim - The claim.
 * @returns A claim's GB a process.
 */
function claimGB(ws: Workspace, claim: ClaimBasis): number | undefined {
  if (claim === 'drawn') return undefined
  if (claim === 'headless') return config(ws).engine.headlessClaimGB
  return learnedClaimGB(claim.peakGB)
}

/**
 * What an engine run is: its scenario recipe, if any, and what its processes claim, one basis for
 * all or one a process, as a scenario's copies may draw differently (headless by default).
 */
export type ClaimRun = Readonly<{
  recipe?: Readonly<{ memoryGB?: number | undefined }> | undefined
  claim?: ClaimBasis | readonly ClaimBasis[] | undefined
}>

/**
 * The basis of process `index` of `run`.
 * @param run - The run.
 * @param index - The index.
 * @returns The basis of process `index` of `run`.
 */
const basisOf = (run: ClaimRun, index: number): ClaimBasis => {
  const { claim } = run
  if (claim === undefined || typeof claim === 'string' || 'peakGB' in claim)
    return claim ?? 'headless'
  return claim[index] ?? 'headless'
}

/**
 * The engines of a run of `copies` Godot processes, as admission declares them: each held to the
 * per-process setting (a scenario recipe's memoryGB, else engine.memoryGB; GODOT_CLI_MEMORY_GB for
 * one run), whose failure names it; each claiming by its basis (headless by default), at most its
 * limit. A setting of 0 caps nothing, and each process claims engine.headlessClaimGB, or its
 * learned peak.
 * @param ws - The checkout.
 * @param copies - The copies.
 * @param run - The run.
 * @returns The engines of a run of `copies` Godot processes, as admission declares them.
 */
export function engineClaims(ws: Workspace, copies = 1, run: ClaimRun = {}): Engine[] {
  const where =
    run.recipe === undefined ? 'engine.memoryGB' : "the recipe's memoryGB, else engine.memoryGB"
  const { gb } = memorySetting(ws, run.recipe?.memoryGB)
  const limitBytes = gb > 0 ? Math.round(gb * gib) : undefined
  const setting = `${where}, GODOT_CLI_MEMORY_GB for one run`
  const headlessBytes = Math.round(config(ws).engine.headlessClaimGB * gib)
  return Array.from({ length: copies }, (_, index) => {
    const basis = basisOf(run, index)
    const wanted = claimGB(ws, basis)
    const own = wanted === undefined ? (limitBytes ?? headlessBytes) : Math.round(wanted * gib)
    const claimBytes = Math.max(1, Math.min(own, limitBytes ?? own))
    return {
      render: basis === 'headless' ? 'headless' : 'drawn',
      memory: { claimBytes, limitBytes, setting },
    }
  })
}

/**
 * What `engines` claim together, and the most one of them may hold.
 * @param engines - The engines.
 * @returns What `engines` claim together, and the most one of them may hold.
 */
const totals = (engines: readonly Engine[]) => ({
  claimBytes: engines.reduce((sum, { memory }) => sum + memory.claimBytes, 0),
  processBytes: Math.max(0, ...engines.map(({ memory }) => memory.limitBytes ?? 0)),
  totalBytes: engines.reduce((sum, { memory }) => sum + (memory.limitBytes ?? 0), 0),
})

/**
 * Refuses a scenario run of several copies whose claim is more than the machine's whole engine
 * memory budget: taking all of it, the run would play alone and still not fit, so its copies would
 * run the machine out of memory. A single process keeps the cap a claim over the budget gets,
 * running alone; a scenario lowers its recipe instead. Nothing with admission off.
 *
 * @param engines - The engines.
 * @param run - The run.
 * @throws ToolError MEMORY_OVER_BUDGET naming the recipe field that fits it.
 */
export function refuseOversizeClaim(
  engines: readonly Engine[],
  run: Readonly<{ headlessClients: boolean }>,
): void {
  const [first] = engines
  if (first === undefined || engines.length <= 1) return
  const { claimBytes, processBytes, totalBytes } = totals(engines)
  const pool = memoryPool(totalBytes)
  if (pool.budget?.off === true || claimBytes <= pool.size) return
  const fix = run.headlessClients
    ? 'lower its memoryGB'
    : 'set its headlessClients, so only the host draws and each client claims engine.headlessClaimGB, or lower its memoryGB'
  const instead = `To fit, edit the recipe: ${fix}.`
  throw new ToolError(
    'MEMORY_OVER_BUDGET',
    `The run's ${engines.length} copies claim ${gigabytes(claimBytes)} GB of engine memory (each may hold ${gigabytes(processBytes)} GB, ${first.memory.setting}), more than the machine's whole ${gigabytes(pool.size)} GB budget (${pool.source}): even alone it would not fit. ${instead}`,
    {
      refused: `${gigabytes(claimBytes)} GB of the machine's ${gigabytes(pool.size)} GB engine memory budget`,
      heldBy: [],
      instead,
      claimGB: gigabytes(claimBytes),
      budgetGB: gigabytes(pool.size),
      copies: engines.length,
    },
  )
}

/**
 * An operation's description, with what holds of its memory when it runs Godot (needs.memory).
 * @param description - The description.
 * @param needs - The needs.
 * @returns An operation's description, with what holds of its memory when it runs Godot.
 */
export function withMemoryNote(description: string, needs?: Readonly<RoomNeeds>): string {
  if (needs?.memory !== true) return description
  return `${description} Each Godot process may hold engine.memoryGB resident (default ${defaultMemoryGB}; a scenario recipe's memoryGB for its copies; GODOT_CLI_MEMORY_GB for one run), a scenario run that times its copies: past it the run is stopped and fails MEMORY_LIMIT, naming the process and its memory. While Godot runs it claims what it is expected to hold of the machine's engine memory (RAM less 4 GB, or ENGINE_RUNTIME_MEMORY_BUDGET_GB): engine.headlessClaimGB a headless process (default ${defaultHeadlessClaimGB}), a scenario's copy its recent peak drawn its way a quarter higher, a drawn process its whole limit; a run past its claim while the machine is under engine.memoryFloorGB available is stopped and fails LOW_MEMORY, retryable; a run whose claim does not fit waits its turn, naming the runs that hold it, as it does for engine slots, and a scenario's copies that claim more than the whole budget fail MEMORY_OVER_BUDGET at once. Under engine.memoryFloorGB of memory available (default ${defaultMemoryFloorGB}; GODOT_CLI_MEMORY_FLOOR_GB for one run) a launch waits for memory to free, holding no engine slots, its job showing the wait, as long as a slot wait (5 minutes in a job), then fails LOW_MEMORY, retryable. Inside another run's claim (render run's, a gate's) nothing waits: a launch that claim covers starts at once, whatever the floor, and one that needs more fails LOW_MEMORY at once under the floor, naming that run, or RESOURCE_BUSY when the slots or memory it lacks are taken.`
}

/** What an operation's job needs free before it starts. */
export interface RoomNeeds {
  /** Fails LOW_DISK under disk.floorGB free: the run writes shots and logs. */
  readonly disk?: boolean
  /** Fails MEMORY_FLOOR_UNREACHABLE for a memory floor over the machine's RAM: the run starts Godot. */
  readonly memory?: boolean
}

/**
 * Fails LOW_DISK, or MEMORY_FLOOR_UNREACHABLE, when the machine lacks room an operation needs and
 * no wait could give it. A dip under the memory floor is left to each engine launch's admission,
 * which waits for it.
 * @param ws - The checkout.
 * @param needs - The needs.
 */
export function assertRoom(ws: Workspace, needs: Readonly<RoomNeeds>): void {
  if (needs.disk === true) assertDiskRoom(ws)
  if (needs.memory === true) assertFloorReachable(memoryFloor(ws))
}

/**
 * Doctor's memory safeguard: the GB free, the floor, one Godot process's limit and its scope, and
 * what a run claims of the machine's engine memory.
 */
export interface MemoryReport {
  readonly availableGB: number
  readonly floorGB: number
  readonly processLimitGB: number
  readonly source: string
  readonly scope: string
  readonly headlessClaimGB: number
  readonly claim: string
}

/**
 * Doctor's memory section: the memory available and its floor, the limit of a Godot process and
 * where it came from, whether systemd backs it with a scope here, and what a run claims.
 * @param ws - The checkout.
 * @param env - The environment it runs under.
 * @returns Doctor's memory section.
 */
export function memoryReport(
  ws: Workspace,
  env: Readonly<Record<string, string | undefined>>,
): MemoryReport {
  const { gb, source } = memorySetting(ws)
  return {
    availableGB: gigabytes(availableBytes()),
    floorGB: memoryFloorSetting(ws).gb,
    processLimitGB: gb,
    source,
    scope: gb > 0 ? scopeSupport(env) : 'watchdog only',
    headlessClaimGB: Math.min(config(ws).engine.headlessClaimGB, gb),
    claim: `A run claims what it is expected to hold, at most its limit: a headless process engine.headlessClaimGB, a scenario's copy with recent plays drawn its way that peak ×${peakHeadroom} (rounded up to ${claimStepGB} GB), a drawn process its whole limit. Past its claim while the machine is under the floor, a run is stopped LOW_MEMORY.`,
  }
}
