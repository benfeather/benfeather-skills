// The placement audit's report: the findings gd/placement_audit.gd gives, placed in the audit
// file's areas and counted. It holds nothing that differs between two runs of one seed.
import { z } from 'zod'

import { vec3 } from '../scene/capture-file.ts'
import { tolerance, type Area, type AuditFile } from './audit-file.ts'

/** Findings named in a result before it points at the report. */
const shownFindings = 20
/** Where a finding outside every area is counted. */
const elsewhere = 'elsewhere'
/** Decimals a length is rounded to: a tenth of a millimetre. */
const decimals = 4

const found = {
  path: z.string(),
  mount: z.string(),
  at: vec3,
}
const floating = z.object({
  ...found,
  kind: z.literal('floating'),
  gap: z.number().nullable(),
  other: z.string().nullable(),
})
const clipping = z.object({
  ...found,
  kind: z.literal('clipping'),
  depth: z.number(),
  other: z.string(),
})

/** What gd/placement_audit.gd writes on a pass. */
export const auditOutcome = z.object({
  pieces: z.number(),
  findings: z.array(z.discriminatedUnion('kind', [floating, clipping])),
})

const placed = { area: z.string(), goto: z.string().optional() }
const finding = z.discriminatedUnion('kind', [floating.extend(placed), clipping.extend(placed)])

/** A prop that floats, over `other` by `gap` (null over nothing), or one clipping into `other`. */
export type Finding = Readonly<z.infer<typeof finding>>

const counts = z.object({ floating: z.number(), clipping: z.number() })

/** Findings by kind. */
export type Counts = Readonly<z.infer<typeof counts>>

/** What report.json holds. */
export const reportSchema = z.object({
  scene: z.string(),
  seed: z.number(),
  tolerance,
  pieces: z.number(),
  counts,
  areas: z.record(z.string(), counts),
  findings: z.array(finding),
})

/** A placement audit's report. */
export type Report = Readonly<z.infer<typeof reportSchema>>

// Adding 0 turns the -0 a rounding may leave into 0.
const rounded = (value: number): number => Number(value.toFixed(decimals)) + 0

const axes = [0, 1, 2] as const

function isIn(area: Area, path: string, at: Finding['at']): boolean {
  if ('node' in area) return path === area.node || path.startsWith(`${area.node}/`)
  const [one, other] = area.box
  return axes.every(
    (axis) =>
      at[axis] >= Math.min(one[axis], other[axis]) && at[axis] <= Math.max(one[axis], other[axis]),
  )
}

const gotoLine = (line: string, at: Finding['at']): string =>
  line
    .replaceAll('{x}', String(at[0]))
    .replaceAll('{y}', String(at[1]))
    .replaceAll('{z}', String(at[2]))

/**
 * Counts findings by kind.
 * @param findings - The findings.
 * @returns How many of each kind.
 */
function countKinds(findings: readonly Pick<Finding, 'kind'>[]): Counts {
  const clips = findings.filter((each) => each.kind === 'clipping').length
  return { floating: findings.length - clips, clipping: clips }
}

/**
 * The report of what the runner found: each finding in the first area that holds it, with its
 * teleport line, and the counts.
 * @param file - The audit file.
 * @param run - The scene's path and the seed it was built with.
 * @param outcome - What the runner found.
 * @returns The report.
 */
export function reportOf(
  file: Pick<AuditFile, 'areas' | 'goto' | 'tolerance'>,
  run: Readonly<{ scene: string; seed: number }>,
  outcome: z.infer<typeof auditOutcome>,
): Report {
  const findings = outcome.findings.map((each): Finding => {
    const at = [rounded(each.at[0]), rounded(each.at[1]), rounded(each.at[2])] as const
    const where = {
      at,
      area: file.areas.find((area) => isIn(area, each.path, at))?.name ?? elsewhere,
      ...(file.goto === undefined ? {} : { goto: gotoLine(file.goto, at) }),
    }
    return each.kind === 'floating'
      ? { ...each, ...where, gap: each.gap === null ? null : rounded(each.gap) }
      : { ...each, ...where, depth: rounded(each.depth) }
  })
  const names = [...file.areas.map((area) => area.name), elsewhere]
  return {
    ...run,
    tolerance: file.tolerance,
    pieces: outcome.pieces,
    counts: countKinds(findings),
    areas: Object.fromEntries(
      names.map((name) => [name, countKinds(findings.filter((each) => each.area === name))]),
    ),
    findings,
  }
}

/**
 * Words a count.
 * @param count - The findings by kind.
 * @returns The words.
 */
export const describeCounts = (count: Counts): string =>
  `${count.floating} floating, ${count.clipping} clipping`

function describeFinding(given: Finding): string {
  const at = `at ${given.at.join(',')} in ${given.area}`
  if (given.kind === 'clipping')
    return `clipping ${given.path} and ${given.other}, ${given.depth} m deep, ${at}`
  const over = given.gap === null ? 'nothing' : `${given.other} by ${given.gap} m`
  return `floating ${given.path} over ${over}, ${at}`
}

/**
 * A line for each finding, the first few only.
 * @param findings - The findings.
 * @returns The lines, the last saying how many more there are.
 */
export function findingLines(findings: readonly Finding[]): string[] {
  const more = findings.length - shownFindings
  return [
    ...findings.slice(0, shownFindings).map((each) => describeFinding(each)),
    ...(more > 0 ? [`... ${more} more`] : []),
  ]
}
