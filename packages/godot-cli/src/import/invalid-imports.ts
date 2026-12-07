import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, type Workspace } from '@benfeather-skills/engine-runtime'

import { changeSet } from '../change/change-set.ts'

/**
 * Puts back, from the index, each tracked .import file an import rewrote to valid=false, as Godot
 * does for a source it fails to import (an LFS pointer, say): Godot skips a source its .import file
 * calls invalid on every later import, so its loads fail until the file is restored.
 *
 * @param ws - The checkout whose .import files to check.
 * @returns The .import files it put back.
 */
export function restoreInvalidImports(ws: Workspace): string[] {
  if (ws.gitRoot === null) return []
  // An .import git doesn't hold has no copy in the index to put back.
  const invalid = changeSet(ws, { kind: 'uncommitted' })
    .paths.filter((change) => change.difference !== 'added' && change.path.endsWith('.import'))
    .map((change) => change.path)
    .filter((path) => {
      const full = join(ws.root, path)
      return existsSync(full) && /^valid=false$/mu.test(readFileSync(full, 'utf8'))
    })
  if (invalid.length > 0) git(ws.root, ['checkout', '--', ...invalid])
  return invalid
}
