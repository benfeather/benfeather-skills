// GUT's Run Summary in its output: each test it lists as not passing, with its first failed
// assertion. GUT's JUnit report gives a test that failed and called pending() as pending alone,
// with no failure, since its status puts pending before failing (#328); its summary still lists
// the failure.

import { present } from '../core/narrow.ts'

const runSummary = /^= Run Summary$/u
const totals = /^Totals$/u
const scriptHeading = /^res:\/\/(\S+?\.gd(?:\.\w+)?)$/u
const testLine = /^- (\S+)$/u
/** A logger entry, `[Failed]: <text>`, `[Pending]: <text>` or `[Risky] ...`. */
const entry = /^\s+\[\w+\]/u
const failedEntry = /^\s+\[Failed\]:\s*(.*)$/u

/**
 * The lines of each Run Summary in the output, each up to its Totals.
 * @param text - The text.
 * @returns The lines of each Run Summary in the output, each up to its Totals.
 */
function summaryLines(text: string): string[] {
  const lines: string[] = []
  let inSummary = false
  for (const line of text.split('\n')) {
    if (runSummary.test(line)) inSummary = true
    else if (totals.test(line)) inSummary = false
    else if (inSummary) lines.push(line)
  }
  return lines
}

/**
 * A test's first failure in its lines of the summary: its `[Failed]:` entry and the lines it spans.
 * @param lines - The lines.
 * @returns A test's first failure in its lines of the summary.
 */
function firstFailure(lines: readonly string[]): string | undefined {
  const at = lines.findIndex((line) => failedEntry.test(line))
  if (at < 0) return undefined
  const rest = lines.slice(at + 1)
  const end = rest.findIndex((line) => entry.test(line) || line.trim() === '')
  const first = failedEntry.exec(present(lines[at], 'a failure'))?.[1]
  return [first, ...rest.slice(0, end < 0 ? rest.length : end)]
    .join(' ')
    .replaceAll(/\s+/gu, ' ')
    .trim()
}

/**
 * Each test the summary lists, keyed `<suite>.<function>`, with the lines under it.
 * @param lines - The lines.
 * @returns Each test the summary lists, keyed `<suite>.<function>`, with the lines under it.
 */
function testBlocks(lines: readonly string[]): (readonly [string, readonly string[]])[] {
  const blocks: (readonly [string, string[]])[] = []
  let suite = ''
  let block: string[] = []
  for (const line of lines) {
    const heading = scriptHeading.exec(line)
    const test = testLine.exec(line)
    if (heading === null && test === null) block.push(line)
    else block = []
    if (heading !== null) suite = present(heading[1], 'a script')
    if (test !== null) blocks.push([`${suite}.${present(test[1], 'a test name')}`, block])
  }
  return blocks
}

/**
 * Each test GUT's Run Summary lists with a failed assertion, keyed `<suite>.<function>` (the suite
 * as its JUnit report names it, `tests/a_test.gd` or `tests/a_test.gd.Inner`), to its first failure
 * with its whitespace collapsed, as its report gives one: `<assertion> at line <n>`.
 * @param text - The text.
 * @returns Each test GUT's Run Summary lists with a failed assertion, keyed `<suite>.<function>`.
 */
export function summaryFailures(text: string): ReadonlyMap<string, string> {
  const failures = new Map<string, string>()
  for (const [key, lines] of testBlocks(summaryLines(text))) {
    const failure = firstFailure(lines)
    if (failure !== undefined && !failures.has(key)) failures.set(key, failure)
  }
  return failures
}
