// The scene placement-audit compare command: two reports of one scene and seed, before and after a
// change, and the findings the change fixed and made.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, type Context } from '../core/operations.ts'
import { readCaptureFile } from '../scene/capture-file.ts'
import { describeCounts, findingLines, reportSchema, type Finding, type Report } from './report.ts'

/** Findings of one kind this close, in metres, are one finding under another name. */
const samePlace = 0.05

const apart = (a: Finding, b: Finding): number =>
  Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2])

// Godot names no node with a colon, so a name holding one is an unnamed node's, a copy's or an
// island's, counted among its siblings: another build may give it to another piece.
const isNamed = (given: Finding): boolean => ![given.path, given.other].join(' ').includes(':')

const near = (a: Finding, b: Finding): boolean => apart(a, b) <= samePlace
const alike = (a: Finding, b: Finding): boolean => a.path === b.path && a.other === b.other

type Changes = Readonly<{ made: readonly Finding[]; fixed: readonly Finding[] }>

/**
 * The changes left once each finding made is matched with one fixed that is the same.
 * @param changes - The findings only one report has so far.
 * @param same - Whether two findings of one kind are the same.
 * @returns The findings that match none.
 */
function unmatched(changes: Changes, same: (a: Finding, b: Finding) => boolean): Changes {
  const fixed = [...changes.fixed]
  const made = changes.made.filter((now) => {
    const match = fixed.findIndex((then) => then.kind === now.kind && same(then, now))
    if (match !== -1) fixed.splice(match, 1)
    return match === -1
  })
  return { made, fixed }
}

/**
 * The findings only one report has. A finding is in both when each has one of its kind in the same
 * place, or of the same named pieces.
 * @param before - The report's findings before the change.
 * @param after - Those after it.
 * @returns The findings made and fixed.
 */
function changedFindings(before: readonly Finding[], after: readonly Finding[]): Changes {
  return [
    (a: Finding, b: Finding) => near(a, b) && alike(a, b),
    near,
    (a: Finding, b: Finding) => isNamed(a) && alike(a, b),
  ].reduce<Changes>((changes, same) => unmatched(changes, same), { made: after, fixed: before })
}

/** What scene placement-audit compare reports. */
export interface CompareData {
  readonly result: string
  readonly areas: readonly string[]
  readonly new: readonly string[]
  readonly fixed: readonly string[]
}

function requireAlike(before: Report, after: Report): void {
  for (const key of ['scene', 'seed', 'tolerance'] as const) {
    const [was, is] = [JSON.stringify(before[key]), JSON.stringify(after[key])]
    if (was !== is)
      throw new ToolError(
        'INVALID_ARGUMENT',
        `The reports differ in ${key} (${was} and ${is}), so their findings can't be compared: audit both sides alike.`,
      )
  }
}

/**
 * Compares two reports.
 * @param before - The report before the change.
 * @param after - The report after it.
 * @returns The counts by area, and the findings made and fixed.
 * @throws ToolError INVALID_ARGUMENT when the reports audit different things.
 */
export function compareReports(before: Report, after: Report): CompareData {
  requireAlike(before, after)
  const { made, fixed } = changedFindings(before.findings, after.findings)
  const names = new Set([...Object.keys(before.areas), ...Object.keys(after.areas)])
  const none = { floating: 0, clipping: 0 }
  return {
    result: `${made.length} new, ${fixed.length} fixed; ${describeCounts(before.counts)} before, ${describeCounts(after.counts)} after`,
    areas: [...names].map(
      (name) =>
        `${name}: ${describeCounts(before.areas[name] ?? none)} -> ${describeCounts(after.areas[name] ?? none)}`,
    ),
    new: findingLines(made),
    fixed: findingLines(fixed),
  }
}

const readReport = (ctx: Context, path: string) => readCaptureFile(ctx, path, reportSchema)

define({
  name: 'scene placement-audit compare',
  description:
    "Compare two scene placement-audit reports of one scene, seed and tolerances, before and after a change: each area's counts, and the findings the change made (new) and fixed. A finding is the same in both when one of its kind lies within 5 cm, or names the same pieces; a piece with no name of its own (an unnamed node, a copy, an island) is matched by place alone. New findings are a result, not a failure. A placement fix is done when it leaves no new ones.",
  schema: z
    .object({
      before: z.string().describe("The earlier audit's report.json, in the project."),
      after: z.string().describe("The later audit's report.json, in the project."),
    })
    .strict(),
  positional: ['before', 'after'],
  handler: (ctx, input): CompareData =>
    compareReports(readReport(ctx, input.before), readReport(ctx, input.after)),
})
