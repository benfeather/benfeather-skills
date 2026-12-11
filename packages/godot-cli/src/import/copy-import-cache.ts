import { constants, cpSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { importCachePaths } from './import-cache-paths.ts'

/**
 * Copies the reusable parts of the import cache at `from` (importCachePaths) into the project at
 * `to`, as reflinks where the filesystem allows, keeping their times and skipping symlinks and the
 * parts `from` lacks.
 * @param from - Where it starts.
 * @param to - Where it ends.
 */
export function copyImportCache(from: string, to: string): void {
  for (const path of [importCachePaths.directory, ...importCachePaths.files]) {
    if (!existsSync(join(from, path))) continue
    const target = join(to, path)
    mkdirSync(dirname(target), { recursive: true })
    cpSync(join(from, path), target, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      preserveTimestamps: true,
      filter: (file) => !lstatSync(file).isSymbolicLink(),
    })
  }
}
