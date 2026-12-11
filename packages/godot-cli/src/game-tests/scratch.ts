// A test run's scratch: res://.tmp/ in its private project, kept in the job.

import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { type Context, jobOf } from '../core/operations.ts'

/**
 * Where the job keeps its tests' scratch, made once a run's project links to it (testScratch).
 * @param ctx - The operation's context.
 * @returns Where the job keeps its tests' scratch, made once a run's project links to it.
 */
export const scratchFolder = (ctx: Context): string => join(jobOf(ctx).directory, 'scratch')

/**
 * A shard's own folder in the job's scratch, named by its 1-based number.
 * @param shard - The shard.
 * @returns A shard's own folder in the job's scratch, named by its 1-based number.
 */
const shardFolder = (shard: number): string => `shard-${String(shard)}`
const isShardFolder = (entry: string): boolean => /^shard-\d+$/u.test(entry)

/**
 * The scratch folder a test reaches as res://.tmp/: the private project leaves out the checkout's
 * .tmp/, and a folder of its own would go with it at the run's end, so its .tmp is a link to the
 * job's scratch/, kept with the job's logs, or to a folder of its own there for a `shard`, so tests
 * in sibling shards may write the same name at once. Godot's filesystem scan passes over it, as it
 * does the checkout's .tmp/.
 * @param ctx - The operation's context.
 * @param project - The project.
 * @param shard - The shard.
 * @returns The scratch folder a test reaches as res://.tmp/.
 */
export function testScratch(ctx: Context, project: string, shard?: number): string {
  const scratch = scratchFolder(ctx)
  const linked = shard === undefined ? scratch : join(scratch, shardFolder(shard))
  mkdirSync(linked, { recursive: true })
  writeFileSync(join(linked, '.gdignore'), '')
  // The private project is new, and leaves out the checkout's .tmp/.
  symlinkSync(linked, join(project, '.tmp'))
  return linked
}

/**
 * The scratch folder, for the result, when a test wrote to it (or, for a sharded run's, to a
 * shard's); none when no run reached it.
 * @param scratch - The scratch.
 * @returns The scratch folder, for the result, when a test wrote to it.
 */
export function scratchWritten(scratch: string): { scratch?: string } {
  if (!existsSync(scratch)) return {}
  const written = readdirSync(scratch, { recursive: true, encoding: 'utf8' }).some(
    (entry) => basename(entry) !== '.gdignore' && !isShardFolder(entry),
  )
  return written ? { scratch } : {}
}
