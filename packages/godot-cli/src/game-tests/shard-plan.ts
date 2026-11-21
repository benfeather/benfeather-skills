// A GUT run's shard plan: how many shards the machine has room for, and their files.

import { inheritsGrant, memoryPool, poolStatus } from 'dev-runtime'

import { config, minShardFiles } from '../core/config.ts'
import { engineMemory, godotPool } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { gutTimes } from './gut-times.ts'
import { partition, shardCount, type ShardRoom } from './shards.ts'

/**
 * What bounds this run's shards as it starts: the profile, and the machine's slots and memory
 * budget.
 */
function shardRoom(ctx: Context): ShardRoom {
  const memory = engineMemory(ctx.ws, 1, { claim: 'headless' })
  const pool = poolStatus(memoryPool())
  return {
    most: config(ctx.ws).tests.shards,
    fewest: minShardFiles,
    slots: godotPool(ctx.ws).size,
    claims:
      memory === undefined || pool.size === 0
        ? undefined
        : Math.floor(pool.size / memory.claimBytes),
  }
}

/**
 * The tests split into the shards this run plays: one for a small run, and one for a run inside an
 * engine slot or memory claim it inherits (merge-tests inside a held grant), whose processes would
 * all share that one grant; else see shardCount and partition.
 */
export function planShards(ctx: Context, tests: readonly string[]): string[][] {
  if (inheritsGrant(godotPool(ctx.ws), ctx.env) || inheritsGrant(memoryPool(), ctx.env))
    return [[...tests]]
  return partition(tests, gutTimes(ctx.ws), shardCount(tests.length, shardRoom(ctx)), minShardFiles)
}
