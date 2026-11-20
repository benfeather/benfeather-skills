import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { extensionSource } from './extension-source.ts'
import { readExtensionCopy } from './read-extension-copy.ts'
import type { ExtensionRemoval } from './restore-extension-install.ts'

/**
 * The scripts an older bundle left in its folder that the shipped bundle no longer has: each .gd
 * godot-dev stamped with a valid trailer and the bundle lacks, with its .uid. An edited or
 * unstamped script is the project's, so it stays.
 *
 * @param folder - The project's bundle folder.
 * @param shipped - The file names of the shipped bundle's scripts.
 * @returns Each stale script with its bytes and its .uid's, for the install to remove and a
 *   rollback to put back; none when the folder is absent.
 */
export function staleHelpers(
  folder: string,
  shipped: ReadonlySet<string>,
): readonly ExtensionRemoval[] {
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) return []
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.gd') && !shipped.has(entry.name))
    .flatMap(({ name }) => {
      const file = join(folder, name)
      const copy = readFileSync(file)
      // Matched against an empty body, a copy with a valid trailer reads as stamped, and one with a
      // broken trailer or none as edited (or legacy, a main script's frozen release).
      if (extensionSource(Buffer.alloc(0), copy).match !== 'stamped') return []
      return [{ file, copy, uid: readExtensionCopy(`${file}.uid`) }]
    })
}
