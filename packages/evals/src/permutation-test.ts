import { reaches } from './keep-rule.ts'

/**
 * Counts the ways to deal ranked runs to two groups, by how many pairs the first group wins.
 * The top-ranked run is either the first group's, and beats every run of the second, or the
 * second's, and beats none that counts; what is left is the same count with one run fewer.
 *
 * @param first - How many runs the first group has.
 * @param second - How many the second has.
 * @returns The number of ways at each win total, from no win to all of them.
 */
function arrangementsByWins(first: number, second: number): readonly number[] {
  let shorter: readonly (readonly number[])[] = Array.from({ length: second + 1 }, () => [1])
  for (let size = 1; size <= first; size += 1) {
    const counts: (readonly number[])[] = []
    for (const [others, below] of shorter.entries()) {
      const topIsFirst = [...Array.from({ length: others }, () => 0), ...below]
      const topIsSecond = counts.at(-1) ?? []
      counts.push(topIsFirst.map((ways, wins) => ways + (topIsSecond[wins] ?? 0)))
    }
    shorter = counts
  }
  return shorter.slice(second).flat()
}

/**
 * Adds up counts.
 *
 * @param counts - The counts.
 * @returns Their sum.
 */
function total(counts: readonly number[]): number {
  return counts.reduce((sum, each) => sum + each, 0)
}

/** The pairs of runs between two groups, and how many of them the first group won. */
export interface Contest {
  /** Ties count half. */
  readonly wins: number
  /** How many runs each group has. */
  readonly runs: readonly [number, number]
}

/**
 * The steps a share of pairs is rounded to before shares of different sizes are added up, so
 * their sums stay few enough to count. One fixture's shares lie far more than a step apart.
 */
const STEPS = 2 ** 14

/**
 * The one-sided p-value of an exact permutation test over several contests, such as one per
 * fixture: the share of ways to relabel the runs within each contest alone in which the first
 * groups win at least as large a mean share of their pairs. Every contest counts the same,
 * whatever its size. Rounding can only raise the p-value, by relabellings a few steps short.
 *
 * @param contests - The contests, at least one.
 * @returns The p-value, over 0 and at most 1.
 */
export function pooledP(contests: readonly Contest[]): number {
  let ways: ReadonlyMap<number, number> = new Map([[0, 1]])
  let won = 0
  for (const { wins, runs } of contests) {
    const pairs = runs[0] * runs[1]
    won += (wins / pairs) * STEPS
    const longer = new Map<number, number>()
    for (const [each, more] of arrangementsByWins(...runs).entries()) {
      const step = Math.round((each / pairs) * STEPS)
      for (const [sum, count] of ways) {
        longer.set(sum + step, (longer.get(sum + step) ?? 0) + count * more)
      }
    }
    ways = longer
  }
  const lost = contests.length / 2
  const asFar = [...ways].filter(([sum]) => reaches(sum + lost, won)).map(([, count]) => count)
  return total(asFar) / total([...ways.values()])
}

/**
 * The one-sided p-value of an exact permutation test: the share of ways to relabel two groups'
 * runs in which the first wins at least as many of the pairs between them. Each relabelling is
 * scored on its own pairs, with the runs ranked, since a run's own score already depends on the
 * labels: shuffling those scores instead would pass chance results more often than alpha.
 *
 * @param wins - The pairs the first group won, ties counting half.
 * @param runs - How many runs each group has.
 * @returns The p-value, over 0 and at most 1.
 */
export function permutationP(wins: number, runs: readonly [number, number]): number {
  return pooledP([{ wins, runs }])
}

/**
 * The lowest p-value two groups of runs can give: that of perfect separation.
 *
 * @param runs - How many runs each group has.
 * @returns The p-value.
 */
export function lowestP(runs: readonly [number, number]): number {
  return permutationP(runs[0] * runs[1], runs)
}

/**
 * The fewest runs per condition whose perfect separation reaches alpha: with fewer, no result can
 * settle two conditions.
 *
 * @param alpha - The highest p-value that counts as more than chance, over 0.
 * @returns Runs per condition.
 */
export function fewestRuns(alpha: number): number {
  let runs = 1
  while (lowestP([runs, runs]) > alpha) runs += 1
  return runs
}
