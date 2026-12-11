import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { z } from 'zod'

const lintConfig = z.object({
  'max-line-length': z.number().int().positive().default(100),
  'tab-characters': z.number().int().nonnegative().default(1),
  disable: z.array(z.string()).readonly().default([]),
})

/** The gdlint settings format honours: the line limit, a tab's width in it, and disabled checks. */
export type LintConfig = Readonly<z.infer<typeof lintConfig>>

/**
 * The project's gdlint settings, found as gdlint finds them (searching upward from `root`,
 * preferring `gdlintrc` at each level), or gdlint's defaults where there is no file.
 * @param root - The root folder.
 * @returns The project's gdlint settings, found as gdlint finds them.
 */
export function lintSettings(root: string): LintConfig {
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    const path = ['gdlintrc', '.gdlintrc']
      .map((name) => join(dir, name))
      .find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile() === true)
    if (path === undefined) continue
    return lintConfig.parse(Bun.YAML.parse(readFileSync(path, 'utf8')) ?? {})
  }
  return lintConfig.parse({})
}

/**
 * A line's width as gdlint's max-line-length measures it: code points, a tab `tab-characters` wide.
 * @param line - The line.
 * @param lint - The lint.
 * @returns A line's width as gdlint's max-line-length measures it.
 */
export function lineWidth(line: string, lint: LintConfig): number {
  return Array.from(line.replaceAll('\t', ' '.repeat(lint['tab-characters']))).length
}
