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

/** The ways to deal occurrences to two groups' runs, by how many the first gets. */
interface Deals {
  /** From the fewest the first can get to the most. */
  readonly ways: readonly bigint[]
  /** The place in the ways of the deal that fell. */
  readonly fell: number
}

/**
 * Counts the ways to deal the occurrences in two groups to their runs.
 *
 * @param one - A group's occurrences.
 * @param other - The other's.
 * @returns The ways.
 */
function dealsOf(one: Occurrences, other: Occurrences): Deals {
  const [happened, runs] = one
  const [otherHappened, otherRuns] = other
  const all = happened + otherHappened
  const fewest = Math.max(0, all - otherRuns)
  const ways = Array.from(
    { length: Math.min(runs, all) - fewest + 1 },
    (_, index) => choose(runs, fewest + index) * choose(otherRuns, all - fewest - index),
  )
  return { ways, fell: happened - fewest }
}

/**
 * Deals two strata's occurrences together, each to its own runs.
 *
 * @param one - A stratum's ways.
 * @param other - The other's.
 * @returns The ways, by how many the first group gets over both.
 */
function dealBoth(one: Deals, other: Deals): Deals {
  const ways = Array.from({ length: one.ways.length + other.ways.length - 1 }, (_, sum) =>
    total(one.ways.map((each, index) => each * (other.ways[sum - index] ?? 0n))),
  )
  return { ways, fell: one.fell + other.fell }
}

/**
 * The two-sided p-value of Fisher's exact test stratified, such as by fixture: the share of ways
 * to deal each stratum's occurrences to its own two groups' runs whose total for the first group
 * is no likelier than the one that fell. It is the exact conditional form of the
 * Cochran-Mantel-Haenszel test. Ways are counted in whole numbers, so two equally likely totals
 * always compare as equal.
 *
 * @param strata - Each stratum's two groups, in one order throughout.
 * @returns The p-value, at most 1; 1 when no stratum has runs on both sides.
 */
export function stratifiedFisherP(
  strata: readonly (readonly [one: Occurrences, other: Occurrences])[],
): number {
  const { ways, fell } = strata
    .map(([one, other]) => dealsOf(one, other))
    .reduce((dealt, each) => dealBoth(dealt, each), { ways: [1n], fell: 0 })
  const chosen = ways[fell] ?? 0n
  const asUnlikely = total(ways.filter((each) => each <= chosen))
  return Number((asUnlikely * SCALE) / total(ways)) / Number(SCALE)
}

/**
 * The two-sided p-value of Fisher's exact test: the share of ways to deal the occurrences to the
 * two groups' runs that are no likelier than the way they fell.
 *
 * @param one - A group's occurrences.
 * @param other - The other's.
 * @returns The p-value, at most 1; 1 when either group has no runs.
 */
export function fisherP(one: Occurrences, other: Occurrences): number {
  return stratifiedFisherP([[one, other]])
}
