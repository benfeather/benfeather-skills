import { type PathChange } from '../change/path-change.ts'

/**
 * Every path a change touches: its own, and a rename's old path before it.
 * @param change - The change.
 * @returns Every path a change touches.
 */
export const touchedPaths = (change: PathChange): readonly string[] =>
  change.from === undefined ? [change.path] : [change.from, change.path]
