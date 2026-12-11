import { readFileSync, writeFileSync } from 'node:fs'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import type { LintConfig } from './line-limit.ts'
import { rewrapComments } from './rewrap.ts'

/**
 * Rewraps the comments in the scripts at paths that run past the project's gdlint line limit, or
 * with `check` leaves them alone: either way returns the paths whose text the rewrap changes, so a
 * check fails on what format would rewrite.
 * @param ws - The checkout.
 * @param paths - The paths.
 * @param options - Its options.
 * @param options.check - Whether only to check.
 * @param options.lint - The lint.
 * @returns The texts.
 */
export function rewrapFiles(
  ws: Workspace,
  paths: readonly string[],
  { check, lint }: Readonly<{ check: boolean; lint: LintConfig }>,
): string[] {
  const changed: string[] = []
  for (const path of paths) {
    const full = localPath(ws, path, true)
    const text = readFileSync(full, 'utf8')
    const wrapped = rewrapComments(text, lint)
    if (wrapped === text) continue
    changed.push(path)
    if (!check) writeFileSync(full, wrapped)
  }
  return changed
}
