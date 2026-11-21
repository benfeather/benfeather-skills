// A test run's scratch: res://.tmp/ in its private project, kept in the job.

import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { type Context, jobOf } from '../core/operations.ts'

/** Where the job keeps its tests' scratch, made once a run's project links to it (testScratch). */
export const scratchFolder = (ctx: Context): string => join(jobOf(ctx).directory, 'scratch')

/**
 * The job's scratch folder, which a test reaches as res://.tmp/: the private project leaves out the
 * checkout's .tmp/, and a folder of its own would go with it at the run's end, so its .tmp is a
 * link to scratch/ in the job, kept with the job's logs. Godot's filesystem scan passes over it, as
 * it does the checkout's .tmp/.
 */
export function testScratch(ctx: Context, project: string): string {
  const scratch = scratchFolder(ctx)
  mkdirSync(scratch, { recursive: true })
  writeFileSync(join(scratch, '.gdignore'), '')
  const link = join(project, '.tmp')
  if (!existsSync(link)) symlinkSync(scratch, link)
  return scratch
}

/** The scratch folder, for the result, when a test wrote to it; none when no run reached it. */
export function scratchWritten(scratch: string): { scratch?: string } {
  if (!existsSync(scratch)) return {}
  return readdirSync(scratch).some((entry) => entry !== '.gdignore') ? { scratch } : {}
}
