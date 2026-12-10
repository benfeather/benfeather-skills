import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach } from 'vitest'

import { scratch } from './fixtures.ts'

/**
 * Makes empty folders under the tests' scratch folder, each removed after its test.
 *
 * @param prefix - The start of each folder's name.
 * @returns A maker of one new empty folder.
 */
export function useFolders(prefix: string): () => string {
  const made: string[] = []
  afterEach(() => {
    for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
  })
  return () => {
    mkdirSync(scratch, { recursive: true })
    const folder = mkdtempSync(join(scratch, prefix))
    made.push(folder)
    return folder
  }
}
