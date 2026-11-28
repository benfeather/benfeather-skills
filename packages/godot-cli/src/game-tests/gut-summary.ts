// GUT's Run Summary in its output: each test it lists as not passing, with its first failed
// assertion. GUT's JUnit report gives a test that failed and called pending() as pending alone,
// with no failure, since its status puts pending before failing (#328); its summary still lists
// the failure.

const runSummary = /^= Run Summary$/u
const totals = /^Totals$/u
const scriptHeading = /^res:\/\/(\S+?\.gd(?:\.\w+)?)$/u
const testLine = /^- (\S+)$/u
/** A logger entry, `[Failed]: <text>`, `[Pending]: <text>` or `[Risky] ...`. */
const entry = /^\s+\[(\w+)\]:?\s*(.*)$/u

/** The summary's state as its lines are read: the test under way and its failure so far. */
interface Reading {
  suite?: string
  test?: string
  /** The lines of the failure being read, until the next entry, test or heading ends it. */
  failure?: string[]
}

/**
 * Each test GUT's Run Summary lists with a failed assertion, keyed `<suite>.<function>` (the suite
 * as its JUnit report names it, `tests/a_test.gd` or `tests/a_test.gd.Inner`), to its first failure
 * with its whitespace collapsed, as its report gives one: `<assertion> at line <n>`.
 */
export function summaryFailures(text: string): ReadonlyMap<string, string> {
  const failures = new Map<string, string>()
  const reading: Reading = {}
  let inSummary = false
  const close = (): void => {
    const key = `${reading.suite ?? ''}.${reading.test ?? ''}`
    if (reading.failure !== undefined && !failures.has(key))
      failures.set(key, reading.failure.join(' ').replaceAll(/\s+/gu, ' ').trim())
    delete reading.failure
  }
  for (const line of text.split('\n')) {
    if (runSummary.test(line)) inSummary = true
    if (!inSummary) continue
    const heading = scriptHeading.exec(line)
    const test = testLine.exec(line)
    const logged = entry.exec(line)
    if (heading !== null || test !== null || logged !== null || line.trim() === '') close()
    if (totals.test(line)) inSummary = false
    else if (heading !== null) {
      reading.suite = heading[1]
      delete reading.test
    } else if (test !== null) reading.test = test[1]
    else if (logged?.[1] === 'Failed' && reading.test !== undefined)
      reading.failure = [logged[2] ?? '']
    else if (logged === null) reading.failure?.push(line)
  }
  close()
  return failures
}
