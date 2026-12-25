import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { toJson } from './run-record.ts'

/** The fields of a pilot's file that tell its size, and what the size is of. */
const SIZED = z.object({
  condition: z.string(),
  registration: z.string(),
  harness: z.string(),
  model: z.string(),
  effort: z.string(),
  margin: z.number(),
  allTied: z.boolean(),
  recommended: z.number().nullable(),
})

/** A pilot, as far as its size goes. */
export type SizedPilot = z.infer<typeof SIZED>

/** The fields two pilots must share for their sizes to be of one cohort. */
const SHARED = ['registration', 'harness', 'model', 'effort', 'margin'] as const

/** A pilot's file, and the pilots it can be sized with. */
export interface FiledPilot {
  readonly file: string
  /** Those beside it of the same fixture, model, effort and margin, itself included. */
  readonly pilots: readonly SizedPilot[]
}

/**
 * Writes a pilot beside its runs as `pilot-<condition>.json`, and reads the others there.
 *
 * @param dir - The fixture's folder of runs.
 * @param pilot - The pilot.
 * @returns Its file and the pilots, by file name.
 */
export async function writePilot(dir: string, pilot: SizedPilot): Promise<FiledPilot> {
  const file = join(dir, `pilot-${pilot.condition}.json`)
  await writeFile(file, toJson(pilot))
  const names = (await readdir(dir)).filter((name) => /^pilot-.*\.json$/u.test(name)).toSorted()
  const read = await Promise.all(
    names.map(async (name) => SIZED.parse(JSON.parse(await readFile(join(dir, name), 'utf8')))),
  )
  return {
    file,
    pilots: read.filter((other) => SHARED.every((field) => other[field] === pilot[field])),
  }
}
