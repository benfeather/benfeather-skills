// A GUT run's shard plan: how many shards the machine has room for, and their files.

import { enclosingAdmission, memoryPool, poolStatus } from '@benfeather-skills/engine-runtime'

import { config, minShardFiles } from '../core/config.ts'
import { insideOf } from '../core/engine-admission.ts'
import { engineClaims, godotPool } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { gutTimes } from './gut-times.ts'
import { partition, shardCount, type ShardRoom } from './shards.ts'

/**
 * What bounds this run's shards as it starts: the profile, and the machine's slots and memory
 * budget.
 * @param ctx - The operation's context.
 * @returns What bounds this run's shards as it starts.
 */
function shardRoom(ctx: Context): ShardRoom {
  const [shard] = engineClaims(ctx.ws, 1, { claim: 'headless' })
  const pool = poolStatus(memoryPool())
  return {
    most: config(ctx.ws).tests.shards,
    fewest: minShardFiles,
    slots: godotPool(ctx.ws).size,
    claims:
      shard?.memory.limitBytes === undefined || pool.size === 0
        ? undefined
        : Math.floor(pool.size / shard.memory.claimBytes),
  }
}

/**
 * The tests split into the shards this run plays: one for a small run, and one for a run inside an
 * admission holding engine slots or a memory claim (merge-tests inside a held grant), whose
 * processes would all share that one grant; else see shardCount and partition.
 * @param ctx - The operation's context.
 * @param tests - The tests.
 * @returns The tests split into the shards this run plays.
 */
export function planShards(ctx: Context, tests: readonly string[]): string[][] {
  if (enclosingAdmission(insideOf(ctx))?.engines === true) return [[...tests]]
  return partition(tests, gutTimes(ctx.ws), shardCount(tests.length, shardRoom(ctx)), minShardFiles)
}
