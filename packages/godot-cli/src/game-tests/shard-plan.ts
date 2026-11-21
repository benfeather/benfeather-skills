// A GUT run's shard plan: how many shards the machine has room for as it starts, and their files.

import { memoryPool, poolStatus } from 'dev-runtime'

import { config, minShardFiles } from '../core/config.ts'
import { engineMemory, godotPool } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { gutTimes } from './gut-times.ts'
import { partition, shardCount, type ShardRoom } from './shards.ts'

/** What bounds this run's shards as it starts: the profile, and the machine's free slots and memory. */
function shardRoom(ctx: Context): ShardRoom {
  const memory = engineMemory(ctx.ws, 1, { claim: 'headless' })
  const pool = poolStatus(memoryPool())
  return {
    most: config(ctx.ws).tests.shards,
    fewest: minShardFiles,
    freeSlots: poolStatus(godotPool(ctx.ws)).free,
    freeClaims:
      memory === undefined || pool.size === 0
        ? undefined
        : Math.floor(pool.free / memory.claimBytes),
  }
}

/**
 * The tests split into the shards this run plays: one for a small run, see shardCount and
 * partition.
 */
export function planShards(ctx: Context, tests: readonly string[]): string[][] {
  return partition(tests, gutTimes(ctx.ws), shardCount(tests.length, shardRoom(ctx)))
}
