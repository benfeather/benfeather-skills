/** How often something happened in a group of runs: in how many, of how many. */
export type Occurrences = readonly [happened: number, runs: number]

/** What a share of ways is scaled by before it leaves whole numbers, so 15 of its digits hold. */
const SCALE = 10n ** 15n

/**
 * Counts the ways to choose some of a group's runs.
 *
 * @param runs - The group's size.
 * @param chosen - How many to choose, at most the size.
 * @returns The number of ways.
 */
function choose(runs: number, chosen: number): bigint {
  let ways = 1n
  for (let step = 1; step <= chosen; step += 1) {
    ways = (ways * BigInt(runs - chosen + step)) / BigInt(step)
  }
  return ways
}

/**
 * Adds up ways.
 *
 * @param ways - The ways.
 * @returns Their sum.
 */
function total(ways: readonly bigint[]): bigint {
  return ways.reduce((sum, each) => sum + each, 0n)
}

/**
 * The two-sided p-value of Fisher's exact test: the share of ways to deal the occurrences to the
 * two groups' runs that are no likelier than the way they fell. Ways are counted in whole
 * numbers, so two equally likely splits always compare as equal.
 *
 * @param one - A group's occurrences.
 * @param other - The other's.
 * @returns The p-value, at most 1; 1 when either group has no runs.
 */
export function fisherP(one: Occurrences, other: Occurrences): number {
  const [happened, runs] = one
  const [otherHappened, otherRuns] = other
  const all = happened + otherHappened
  const fewest = Math.max(0, all - otherRuns)
  const splits = Array.from(
    { length: Math.min(runs, all) - fewest + 1 },
    (_, index) => choose(runs, fewest + index) * choose(otherRuns, all - fewest - index),
  )
  const fell = choose(runs, happened) * choose(otherRuns, otherHappened)
  const asUnlikely = total(splits.filter((ways) => ways <= fell))
  return Number((asUnlikely * SCALE) / total(splits)) / Number(SCALE)
}
