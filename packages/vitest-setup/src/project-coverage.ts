// Adds a child process's coverage of a file onto the test workers' coverage of it. The two ran
// different builds of the file, so their maps agree on the constructs but not always on where
// each starts or ends: Bun's source map is sparse, so a start can land on a later token of the
// same line, and an end on another line. The workers' map is the reference: each child entry's
// hits go to the reference entry that starts where it does, or else to the one that starts
// nearest before it on the same line. A child entry with neither stays, so a gap still shows.
import type {
  BranchMapping,
  FileCoverageData,
  Location,
  Range,
} from '@vitest/istanbul-lib-coverage'

interface Table<Mapping, Hits> {
  readonly map: Record<string, Mapping>
  readonly hits: Record<string, Hits>
}

/** How one table finds an entry's start, tells which entries may match, and adds hits. */
interface Kind<Mapping, Hits> {
  readonly start: (mapping: Mapping) => Location
  /** Whether two entries are surely one construct, wherever their starts were mapped. */
  readonly same: (one: Mapping, other: Mapping) => boolean
  readonly alike: (one: Mapping, other: Mapping) => boolean
  readonly add: (one: Hits, other: Hits) => Hits
}

const before = (one: Location, other: Location): boolean =>
  one.line === other.line && one.column <= other.column

/**
 * Finds the reference entry a child entry stands for.
 * @param reference - The workers' table.
 * @param mapping - The child's entry.
 * @param kind - How the table's entries compare.
 * @returns The reference entry's index, or undefined when no entry matches.
 */
function match<Mapping, Hits>(
  reference: Table<Mapping, Hits>,
  mapping: Mapping,
  kind: Kind<Mapping, Hits>,
): string | undefined {
  const same = Object.entries(reference.map).find(([, candidate]) => kind.same(candidate, mapping))
  if (same !== undefined) {
    return same[0]
  }
  const start = kind.start(mapping)
  let best: string | undefined
  let bestColumn = -1
  for (const [id, candidate] of Object.entries(reference.map)) {
    const at = kind.start(candidate)
    if (kind.alike(candidate, mapping) && before(at, start) && at.column > bestColumn) {
      best = id
      bestColumn = at.column
    }
  }
  return best
}

/**
 * Adds one table of a child's coverage onto the reference's.
 * @param reference - The workers' table.
 * @param child - The child's table.
 * @param kind - How the table's entries compare.
 * @returns The reference table with the child's hits added, and any child entry it lacks.
 */
function projectTable<Mapping, Hits>(
  reference: Table<Mapping, Hits>,
  child: Table<Mapping, Hits>,
  kind: Kind<Mapping, Hits>,
): Table<Mapping, Hits> {
  const map = { ...reference.map }
  const hits = { ...reference.hits }
  for (const [id, mapping] of Object.entries(child.map)) {
    const count = child.hits[id]
    if (count === undefined) {
      continue
    }
    const target = match(reference, mapping, kind)
    const previous = target === undefined ? undefined : hits[target]
    if (target !== undefined && previous !== undefined) {
      hits[target] = kind.add(previous, count)
      continue
    }
    const extra = String(Object.keys(map).length)
    map[extra] = mapping
    hits[extra] = count
  }
  return { map, hits }
}

const addCounts = (one: number, other: number): number => one + other
// Two branches match only with as many arms each (`same` and `alike` both compare them)
const addArms = (one: number[], other: number[]): number[] =>
  one.map((count, arm) => count + Number(other.at(arm)))

const never = (): boolean => false
const armStarts = (branch: BranchMapping): string =>
  JSON.stringify(branch.locations.map((arm) => arm.start))

const statements: Kind<Range, number> = {
  start: (range) => range.start,
  same: never,
  alike: () => true,
  add: addCounts,
}
const functions: Kind<FileCoverageData['fnMap'][string], number> = {
  start: (fn) => fn.loc.start,
  same: never,
  alike: () => true,
  add: addCounts,
}
const branches: Kind<BranchMapping, number[]> = {
  start: (branch) => branch.loc.start,
  same: (one, other) => one.type === other.type && armStarts(one) === armStarts(other),
  alike: (one, other) => one.type === other.type && one.locations.length === other.locations.length,
  add: addArms,
}

/**
 * Adds a child process's coverage of a file onto the workers' coverage of the same file.
 * @param reference - The workers' coverage of the file: every construct, hit or not.
 * @param child - A child's coverage of the file, mapped through the build it ran.
 * @returns The workers' coverage with the child's hits added.
 */
export function projectCoverage(
  reference: FileCoverageData,
  child: FileCoverageData,
): FileCoverageData {
  const s = projectTable(
    { map: reference.statementMap, hits: reference.s },
    { map: child.statementMap, hits: child.s },
    statements,
  )
  const f = projectTable(
    { map: reference.fnMap, hits: reference.f },
    { map: child.fnMap, hits: child.f },
    functions,
  )
  const b = projectTable(
    { map: reference.branchMap, hits: reference.b },
    { map: child.branchMap, hits: child.b },
    branches,
  )
  return {
    ...reference,
    statementMap: s.map,
    s: s.hits,
    fnMap: f.map,
    f: f.hits,
    branchMap: b.map,
    b: b.hits,
  }
}
