import { readFileSync } from 'node:fs'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import { lineWidth, type LintConfig } from './line-limit.ts'

/** A line past gdlint's max-line-length: its script, its 1-based number and its width. */
export type OverLongLine = Readonly<{ path: string; line: number; columns: number }>

/**
 * The lines of the scripts at `paths` that gdlint's max-line-length would fail, measured as it
 * measures them, or none when the project disables that check: what format leaves for the agent to
 * reshape by hand before the gate's lint step finds it.
 * @param ws - The checkout.
 * @param paths - The paths.
 * @param lint - The lint.
 * @returns The lines of the scripts at `paths` that gdlint's max-line-length would fail, measured
 *   as it measures them.
 */
export function overLongLines(
  ws: Workspace,
  paths: readonly string[],
  lint: LintConfig,
): OverLongLine[] {
  if (lint.disable.includes('max-line-length')) return []
  return paths.flatMap((path) =>
    readFileSync(localPath(ws, path, true), 'utf8')
      .split(/\r?\n/u)
      .flatMap((text, index) => {
        const columns = lineWidth(text, lint)
        return columns > lint['max-line-length'] ? [{ path, line: index + 1, columns }] : []
      }),
  )
}
