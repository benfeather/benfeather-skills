// godot-dev's settings of the machine's shared run controls (dev-runtime), from godot-dev.json: the
// engine slot pool's size (engine.slots), what a Godot process may hold (engine.memoryGB), the
// memory and disk floors an operation's job needs, and doctor's memory section.

import {
  assertMemoryRoom,
  availableBytes,
  gigabytes,
  memoryLimit,
  repositoryPool,
  scopeSupport,
  type MemoryLimit,
  type Pool,
  type SlotGrant,
  type SlotOptions,
  type Workspace,
  withSlots,
} from 'dev-runtime'

import { config, defaultMemoryFloorGB, defaultMemoryGB } from './config.ts'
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
    return { gb: Number(forced), source: 'GODOT_DEV_MEMORY_FLOOR_GB' }
  return { gb: config(ws).engine.memoryFloorGB, source: 'engine.memoryFloorGB' }
}

/**
 * The limit of an engine run of `copies` Godot processes: each holds at most the per-process
 * setting, and the run that sum. A scenario run passes its `recipe`, whose memoryGB takes
 * engine.memoryGB's place, and whose failure names it as the way to raise the limit. Undefined when
 * the setting is 0, which turns the limit off.
 */
export function engineMemory(
  ws: Workspace,
  copies = 1,
  recipe?: Readonly<{ memoryGB?: number | undefined }>,
): MemoryLimit | undefined {
  const where =
    recipe === undefined ? 'engine.memoryGB' : "the recipe's memoryGB, else engine.memoryGB"
  return memoryLimit(memorySetting(ws, recipe?.memoryGB).gb, copies, {
    setting: `${where}, GODOT_DEV_MEMORY_GB for one run`,
    owner: 'godot-dev',
  })
}

/** An operation's description, with what holds of its memory when it runs Godot (needs.memory). */
export function withMemoryNote(description: string, needs?: Readonly<RoomNeeds>): string {
  if (needs?.memory !== true) return description
  return `${description} Each Godot process may hold engine.memoryGB resident (default ${defaultMemoryGB}; a scenario recipe's memoryGB for its copies; GODOT_DEV_MEMORY_GB for one run), a scenario run that times its copies: past it the run is stopped and fails MEMORY_LIMIT, naming the process and its memory. Under engine.memoryFloorGB of memory available (default ${defaultMemoryFloorGB}; GODOT_DEV_MEMORY_FLOOR_GB for one run) it fails LOW_MEMORY before starting.`
}

/** What an operation's job needs free before it starts. */
export interface RoomNeeds {
  /** Fails LOW_DISK under disk.floorGB free: the run writes shots and logs. */
  readonly disk?: boolean
  /** Fails LOW_MEMORY under engine.memoryFloorGB available: the run starts Godot. */
  readonly memory?: boolean
}

/** Fails LOW_DISK or LOW_MEMORY when the machine lacks the room an operation needs. */
export function assertRoom(ws: Workspace, needs: Readonly<RoomNeeds>): void {
  if (needs.disk === true) assertDiskRoom(ws)
  if (needs.memory !== true) return
  const floor = memoryFloorSetting(ws)
  assertMemoryRoom({
    floorGB: floor.gb,
    setting: floor.source,
    advice: "godot-dev doctor names the machine's engine slots and their holders.",
  })
}

/**
 * Runs `action` on `count` of the engine pool's slots (godotPool). The memory floor (assertRoom)
 * was checked before the queue, which may have taken minutes, so it is checked again once they are
 * granted, just before the launch: other jobs may have taken that memory meanwhile.
 */
export function withEngineSlots<T>(
  ws: Workspace,
  count: number,
  options: Omit<SlotOptions, 'pool'>,
  action: (env: Readonly<Record<string, string | undefined>>, grant: SlotGrant) => Promise<T>,
): Promise<T> {
  return withSlots(ws, count, { ...options, pool: godotPool(ws) }, (env, grant) => {
    assertRoom(ws, { memory: true })
    return action(env, grant)
  })
}

/** Doctor's memory safeguard: the GB free, the floor, one Godot process's limit and its scope. */
export interface MemoryReport {
  readonly availableGB: number
  readonly floorGB: number
  readonly processLimitGB: number
  readonly source: string
  readonly scope: string
}

/**
 * Doctor's memory section: the memory available and its floor, the limit of a Godot process and
 * where it came from, and whether systemd backs it with a scope here.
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
  }
}
