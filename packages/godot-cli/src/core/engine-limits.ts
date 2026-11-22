// godot-dev's settings of the machine's shared run controls (dev-runtime), from godot-dev.json: the
// engine slot pool's size (engine.slots), what a Godot process may hold (engine.memoryGB) and what
// it claims of the machine's engine memory (engine.headlessClaimGB, a scenario's learned peak), the
// memory and disk floors an operation's job needs, and doctor's memory section.

import {
  assertFloorReachable,
  assertMemoryRoom,
  availableBytes,
  awaitMemoryFloor,
  gigabytes,
  memoryLimit,
  memoryPool,
  repositoryPool,
  scopeSupport,
  type MemoryFloor,
  type MemoryLimit,
  type MemoryMachine,
  type Pool,
  type SlotGrant,
  type SlotOptions,
  ToolError,
  type Workspace,
  withMemory,
  withSlots,
} from 'dev-runtime'

import { config, defaultHeadlessClaimGB, defaultMemoryFloorGB, defaultMemoryGB } from './config.ts'
import { assertDiskRoom } from './disk.ts'

/** The repository's engine slot pool, sized by engine.slots: Godot and Blender runs share it. */
export function godotPool(ws: Workspace): Pool {
  return repositoryPool(ws, { slots: config(ws).engine.slots, source: 'engine.slots' })
}

/**
 * The per-process limit in GB and where it came from: GODOT_DEV_MEMORY_GB, else the run's own need
 * (a scenario recipe's memoryGB), else engine.memoryGB.
 */
function memorySetting(ws: Workspace, own?: number): { gb: number; source: string } {
  const forced = process.env['GODOT_DEV_MEMORY_GB'] ?? ''
  if (forced !== '' && Number.isFinite(Number(forced)) && Number(forced) >= 0)
    return { gb: Number(forced), source: 'GODOT_DEV_MEMORY_GB' }
  if (own !== undefined) return { gb: own, source: "the recipe's memoryGB" }
  return { gb: config(ws).engine.memoryGB, source: 'engine.memoryGB' }
}

/** The memory floor in GB and where it came from: GODOT_DEV_MEMORY_FLOOR_GB or engine.memoryFloorGB. */
function memoryFloorSetting(ws: Workspace): { gb: number; source: string } {
  const forced = process.env['GODOT_DEV_MEMORY_FLOOR_GB'] ?? ''
  if (forced !== '' && Number.isFinite(Number(forced)) && Number(forced) >= 0)
    return { gb: Number(forced), source: 'GODOT_DEV_MEMORY_FLOOR_GB in the environment' }
  return { gb: config(ws).engine.memoryFloorGB, source: 'engine.memoryFloorGB in godot-dev.json' }
}

/** The memory floor an engine run needs available to start, as dev-runtime's floor checks take it. */
function memoryFloor(ws: Workspace): MemoryFloor {
  const { gb, source } = memoryFloorSetting(ws)
  return {
    floorGB: gb,
    setting: source,
    advice: "godot-dev doctor names the machine's engine slots and their holders.",
  }
}

/**
 * What an engine run claims a process of the machine's engine memory, the use it is expected to
 * reach: `headless`, engine.headlessClaimGB; `drawn`, its whole limit; or a scenario's recent
 * `peakGB` with headroom.
 */
export type MemoryClaim = 'headless' | 'drawn' | Readonly<{ peakGB: number }>

/** The headroom a learned peak is claimed with, as the scope's MemoryMax sits over the limit. */
const peakHeadroom = 1.25
/** The step in GB a learned claim is rounded up to. */
const claimStepGB = 0.5

/** A claim's GB a process; undefined for the whole limit. Never over the limit (memoryLimit). */
function claimGB(ws: Workspace, claim: MemoryClaim): number | undefined {
  if (claim === 'drawn') return undefined
  if (claim === 'headless') return config(ws).engine.headlessClaimGB
  // Two decimals first, so float noise (2.4 * 1.25) never rounds a step up.
  const wanted = Math.round(claim.peakGB * peakHeadroom * 100) / 100
  return Math.max(claimStepGB, Math.ceil(wanted / claimStepGB) * claimStepGB)
}

/**
 * What an engine run is: its scenario recipe, if any, and what its processes claim, one claim for
 * all or one a process, as a scenario's copies may draw differently (headless by default).
 */
export type MemoryRun = Readonly<{
  recipe?: Readonly<{ memoryGB?: number | undefined }> | undefined
  claim?: MemoryClaim | readonly MemoryClaim[] | undefined
}>

/**
 * The limit of an engine run of `copies` Godot processes: each holds at most the per-process
 * setting, and the run that sum. A scenario run passes its `recipe`, whose memoryGB takes
 * engine.memoryGB's place, and whose failure names it as the way to raise the limit. The run claims
 * `run.claim` a process (headless by default), at most the limit; the watchdog stops it LOW_MEMORY
 * past its claim while the machine is under the memory floor. Undefined when the setting is 0,
 * which turns the limit off.
 */
export function engineMemory(
  ws: Workspace,
  copies = 1,
  run: MemoryRun = {},
): MemoryLimit | undefined {
  const where =
    run.recipe === undefined ? 'engine.memoryGB' : "the recipe's memoryGB, else engine.memoryGB"
  const { gb } = memorySetting(ws, run.recipe?.memoryGB)
  const claim = run.claim ?? 'headless'
  return memoryLimit(gb, copies, {
    setting: `${where}, GODOT_DEV_MEMORY_GB for one run`,
    owner: 'godot-dev',
    claimGB:
      typeof claim === 'string' || 'peakGB' in claim
        ? claimGB(ws, claim)
        : claim.map((each) => claimGB(ws, each) ?? gb),
    floor: memoryFloor(ws),
  })
}

/**
 * Refuses a scenario run of several copies whose claim is more than the machine's whole engine
 * memory budget: taking all of it, the run would play alone and still not fit, so its copies would
 * run the machine out of memory. A single process keeps the cap a claim over the budget gets
 * (memory-lease.ts), running alone; a scenario lowers its recipe instead. Nothing with admission
 * off.
 */
export function refuseOversizeClaim(
  limit: Readonly<MemoryLimit> | undefined,
  run: Readonly<{ copies: number; headlessClients: boolean }>,
): void {
  if (limit === undefined || run.copies <= 1) return
  const pool = memoryPool(limit.totalBytes)
  if (pool.budget?.off === true || limit.claimBytes <= pool.size) return
  const fix = run.headlessClients
    ? "lower the recipe's memoryGB"
    : "set the recipe's headlessClients, so only the host draws and each client claims engine.headlessClaimGB, or lower its memoryGB"
  throw new ToolError(
    'MEMORY_OVER_BUDGET',
    `The run's ${run.copies} copies claim ${gigabytes(limit.claimBytes)} GB of engine memory (each may hold ${gigabytes(limit.processBytes)} GB, ${limit.setting}), more than the machine's whole ${gigabytes(pool.size)} GB budget (${pool.source}): even alone it would not fit. To fit, ${fix}.`,
    {
      claimGB: gigabytes(limit.claimBytes),
      budgetGB: gigabytes(pool.size),
      copies: run.copies,
    },
  )
}

/** An operation's description, with what holds of its memory when it runs Godot (needs.memory). */
export function withMemoryNote(description: string, needs?: Readonly<RoomNeeds>): string {
  if (needs?.memory !== true) return description
  return `${description} Each Godot process may hold engine.memoryGB resident (default ${defaultMemoryGB}; a scenario recipe's memoryGB for its copies; GODOT_DEV_MEMORY_GB for one run), a scenario run that times its copies: past it the run is stopped and fails MEMORY_LIMIT, naming the process and its memory. While Godot runs it claims what it is expected to hold of the machine's engine memory (RAM less 4 GB, or GODOT_DEV_MEMORY_BUDGET_GB): engine.headlessClaimGB a headless process (default ${defaultHeadlessClaimGB}), a scenario's copy its recent peak drawn its way a quarter higher, a drawn process its whole limit; a run past its claim while the machine is under engine.memoryFloorGB available is stopped and fails LOW_MEMORY, retryable; a run whose claim does not fit waits its turn, naming the runs that hold it, as it does for engine slots, and a scenario's copies that claim more than the whole budget fail MEMORY_OVER_BUDGET at once. Under engine.memoryFloorGB of memory available (default ${defaultMemoryFloorGB}; GODOT_DEV_MEMORY_FLOOR_GB for one run) a launch waits for memory to free, holding no engine slots, its job showing the wait, as long as a slot wait (5 minutes in a job), then fails LOW_MEMORY, retryable.`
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
 * no wait could give it. A dip under the memory floor is left to each engine launch, which waits
 * for it (withEngineSlots).
 */
export function assertRoom(ws: Workspace, needs: Readonly<RoomNeeds>): void {
  if (needs.disk === true) assertDiskRoom(ws)
  if (needs.memory === true) assertFloorReachable(memoryFloor(ws))
}

/** How a launch takes engine slots, and the memory limit it claims once they are granted. */
export type EngineSlotOptions = Omit<SlotOptions, 'pool'> & {
  /**
   * The engine run's memory limit, claimed of the machine's engine memory (withMemory) while the
   * engine runs; undefined for a launch that caps nothing: a wrapper, a build or a converter.
   */
  readonly memory: MemoryLimit | undefined
  /** The machine whose memory the floor is read from, when not this one. */
  readonly machine?: MemoryMachine | undefined
}

/**
 * Runs `action` on `count` of the engine pool's slots (godotPool), then holding `options.memory` of
 * the machine's engine memory: taken last, so a memory holder is a running engine, which waits for
 * nothing. Under the memory floor it first waits, bounded, for memory to free (awaitMemoryFloor),
 * holding neither, so its wait holds back no one; once both are granted it checks the floor again
 * and fails LOW_MEMORY rather than wait holding them. The grant's note joins the slots' and the
 * memory's, and its waitedMs adds up every admission wait, the floor's, the slots' and the
 * memory's, so a run's time can leave them all out.
 */
export async function withEngineSlots<T>(
  ws: Workspace,
  count: number,
  options: EngineSlotOptions,
  action: (env: Readonly<Record<string, string | undefined>>, grant: SlotGrant) => Promise<T>,
): Promise<T> {
  const { memory, machine, ...slotOptions } = options
  const floor = memoryFloor(ws)
  const floorWaitMs = await awaitMemoryFloor(floor, { ...slotOptions, machine })
  return withSlots(ws, count, { ...slotOptions, pool: godotPool(ws) }, (slotEnv, grant) =>
    withMemory(ws, memory, { ...slotOptions, env: slotEnv }, (env, claim) => {
      assertMemoryRoom(floor, machine)
      const waitedMs = floorWaitMs + grant.waitedMs + claim.waitedMs
      const notes = [grant.note, claim.note].filter((n) => n !== undefined)
      const note = notes.length > 0 ? { note: notes.join(' ') } : {}
      return action(env, { ...grant, waitedMs, ...note })
    }),
  )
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
