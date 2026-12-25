import { extname } from 'node:path'

import { median } from './averages.ts'
import { changedFiles } from './diff-files.ts'

/** Files a person reads as prose. */
const PROSE = new Set(['.md', '.mdx', '.rst', '.txt'])

/** Files that hold records beside the prose, such as a stand-in tracker's log; neither prose nor code. */
const DATA = new Set(['.csv', '.json', '.jsonl', '.toml', '.yaml', '.yml'])

/** The words one run added to prose, and whether it changed code. */
interface Written {
  readonly words: number
  readonly code: boolean
}

/**
 * Finds the extension of the file a part of a diff changes.
 *
 * @param file - The part.
 * @returns The extension, with its dot.
 */
function extensionOf(file: string): string {
  const header = file.slice(0, file.search(/"?(?:\n|$)/u))
  return extname(header).toLowerCase()
}

/**
 * Counts what one run wrote.
 *
 * @param diff - Its diff.
 * @returns The words on the lines it added to prose files, and whether it changed any code.
 */
function writtenIn(diff: string): Written {
  const files = changedFiles(diff).map((file) => ({ file, extension: extensionOf(file) }))
  const prose = files.filter(({ extension }) => PROSE.has(extension))
  const lines = prose
    .map(({ file }) => file)
    .join('\n')
    .matchAll(/^\+(?!\+\+ ).*/gmu)
  const added = Array.from(lines, ([line]) => line.slice(1)).join('\n')
  return {
    words: Array.from(added.matchAll(/\S+/gu)).length,
    code: files.some(({ extension }) => !PROSE.has(extension) && !DATA.has(extension)),
  }
}

/**
 * Measures the product of a condition's runs where it is prose, such as a spec or tickets.
 *
 * @param diffs - The runs' diffs, at least one.
 * @returns The median words they added to prose, or null when a run changed code or none wrote
 *   any prose.
 */
export function medianProductWords(diffs: readonly string[]): number | null {
  const written = diffs.map((diff) => writtenIn(diff))
  const isProse = written.some(({ words }) => words > 0) && written.every(({ code }) => !code)
  return isProse ? median(written.map(({ words }) => words)) : null
}
