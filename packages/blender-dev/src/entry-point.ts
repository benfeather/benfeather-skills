// The entry points blender-dev starts in processes of their own. Each sits beside the code that
// starts it: as `.ts` source in the workspace, and as a built `.js` bundle in the package's dist/.

import { extname, join } from 'node:path'

/** A process blender-dev starts on an entry point of its own. */
export type EntryPoint = 'worker' | 'gui-worker'

/**
 * The file `entry` runs from, beside this module's own file and with its extension.
 * @param entry - The entry point.
 * @returns Its file's path.
 */
export const entryPointPath = (entry: EntryPoint): string =>
  join(import.meta.dirname, `${entry}${extname(import.meta.filename)}`)
