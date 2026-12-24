import type { Amendment } from './check-record.ts'
import type { Recheck } from './rechecks.ts'

/** How many characters of a registration tell it from another to a reader. */
const SHORT = 12

/**
 * Says what an amendment changed.
 *
 * @param amendment - The amendment.
 * @returns The changed checks and files, in words.
 */
function changesText(amendment: Amendment): string {
  const { checks, files } = amendment
  return [...checks.map((name) => `"${name}"`), ...files.map((file) => `checks/${file}`)].join(', ')
}

/**
 * Formats each recheck as a Markdown list item: which runs' checks were amended or replayed, what
 * changed in the checks, and which results changed with them.
 *
 * @param rechecks - The rechecks.
 * @param registration - The registration the runs stand under now.
 * @returns A line each.
 */
export function recheckLines(rechecks: readonly Recheck[], registration: string): string[] {
  return rechecks.map(({ amendment, runs, unrecorded, changed }) => {
    const what =
      amendment === null
        ? `- Checks replayed (runs: ${runs.length}): the same checks were run again.`
        : `- Checks amended (runs: ${runs.length}): made under \`${amendment.from.slice(0, SHORT)}\`, checked under \`${registration.slice(0, SHORT)}\`, which changed ${changesText(amendment)}.`
    const results = changed.map(
      ({ run, check, passed }) => `${run} now ${passed ? 'passes' : 'fails'} "${check}"`,
    )
    return [
      what,
      ...(results.length === 0 ? [] : [`Results changed: ${results.join('; ')}.`]),
      ...(unrecorded === 0 ? [] : [`Results before weren't recorded (runs: ${unrecorded}).`]),
    ].join(' ')
  })
}
