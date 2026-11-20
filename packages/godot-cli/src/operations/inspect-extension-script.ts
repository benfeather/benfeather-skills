import { lstatSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { extensionSource, type ExtensionMatch } from './extension-source.ts'
import { readExtensionCopy } from './read-extension-copy.ts'

/**
 * A shipped script against the project's copy of it: its path from the project root and its file,
 * the copy's bytes, how the copy matches, the bytes to install and whether it had a .uid.
 */
export type Inspected = {
  readonly path: string
  readonly file: string
  readonly copy: Buffer | null
  readonly match: ExtensionMatch
  readonly stamped: Buffer
  readonly hadUid: boolean
}

/**
 * Reads the project's copy of one shipped script and matches it against the bundled one.
 *
 * @param root - The project checkout.
 * @param bundle - The directory holding the shipped scripts.
 * @param path - The script's install path from the project root.
 * @returns The script as inspected.
 */
export function inspectScript(root: string, bundle: string, path: string): Inspected {
  const file = join(root, path)
  const copy = readExtensionCopy(file)
  const { match, stamped } = extensionSource(readFileSync(join(bundle, basename(path))), copy)
  const hadUid = lstatSync(`${file}.uid`, { throwIfNoEntry: false }) !== undefined
  return { path, file, copy, match, stamped, hadUid }
}
