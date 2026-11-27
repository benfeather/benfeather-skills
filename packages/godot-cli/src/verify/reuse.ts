// The gate's passes: which options a verify's pass key holds, and which earlier pass covers a
// verify, so a gate on a tree that passed returns at once, as one on a commit outside the project
// does.

import { relative } from 'node:path'

import { changeSet, type Workspace } from 'dev-runtime'

import { localPath, projectFolder } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { concludingMerge } from '../setup/concluding-merge.ts'
import { verdictData, verdictOf, type VerdictData } from '../verdict/verdict.ts'
import { earlierPass, gitTree, keepPass, passKey, type EarlierPass } from './passes.ts'
import { stepsText } from './step-cases.ts'
import { verifySteps } from './verify-steps.ts'

/** The gate's options, as its pass key holds them. */
export interface GateOptions {
  readonly files: readonly string[]
  readonly changed: boolean
  readonly noGodot: boolean
  readonly staged: boolean
  readonly scenarios: readonly string[]
  readonly fresh?: boolean
}

/** The project's steps as a pass key holds them: a step added or retargeted judges anew. */
const projectSteps = () => verifySteps().map(({ name, when }) => ({ name, when }))

// A full gate (every file, every step, no scenario) checks all any narrower gate checks.
const fullGate = () => ({
  files: [],
  changed: false,
  head: null,
  noGodot: false,
  staged: false,
  scenarios: [],
  steps: projectSteps(),
})

/** The gate's options that pick its steps: the files named, the changed set's base, and the rest. */
function gateOptions(ws: Workspace, input: GateOptions) {
  const head = input.changed ? (gitTree(ws, ['rev-parse', 'HEAD']) ?? null) : null
  return {
    files: input.files.map((path) => relative(ws.root, localPath(ws, path))).toSorted(),
    changed: input.changed,
    head,
    noGodot: input.noGodot,
    staged: input.staged,
    scenarios: [...input.scenarios].toSorted(),
    steps: projectSteps(),
  }
}

/**
 * The gate's reuse: the earlier pass on this tree (its own options', or a full gate's, which covers
 * any gate that plays no scenario), unless `fresh`, and `keep` to record this run's pass.
 */
export function gateReuse(
  ctx: Context,
  input: GateOptions,
): { earlier?: EarlierPass; keep: () => void } {
  const key = passKey(ctx, 'verify', gateOptions(ctx.ws, input), input.staged)
  if (key === undefined) return { keep: () => {} }
  const keys = input.scenarios.length === 0 ? [key, { ...key, options: fullGate() }] : [key]
  const earlier = input.fresh === true ? undefined : earlierPass(ctx.ws, keys)
  return {
    ...(earlier === undefined ? {} : { earlier }),
    keep: () => {
      keepPass(ctx, key, undefined, input.staged)
    },
  }
}

/**
 * A gate that returns an earlier pass on this tree: it ran no step, and its verdict says so and why
 * (nothing ran, standing on that pass).
 */
export function reusedPass(earlier: EarlierPass): VerdictData & {
  reused: EarlierPass
  steps: []
} {
  return { ...stepless(`job ${earlier.job} passed this tree`), reused: earlier }
}

/** A gate's pass that ran no step, its verdict saying why. */
function stepless(nothingToRun: string): VerdictData & { steps: [] } {
  const run = { noun: 'step', cases: [], nothingToRun }
  return { ...verdictData(verdictOf(run), run.cases), steps: [] }
}

/**
 * The staged gate's pass on a commit wholly outside the project: something is staged in the
 * repository, none of it in the project's folder, and no merge is concluding. Undefined for any
 * other commit, which the gate judges, and always for a project at its repository's root.
 *
 * @throws ToolError from changeSet: GIT_FAILED.
 */
export function outsideProjectPass(ws: Workspace): (VerdictData & { steps: [] }) | undefined {
  if (ws.gitRoot === null || ws.gitRoot === ws.root || concludingMerge(ws)) return undefined
  if (changeSet(ws, { kind: 'staged' }).paths.length > 0) return undefined
  if (changeSet({ ...ws, root: ws.gitRoot }, { kind: 'staged' }).paths.length === 0)
    return undefined
  return stepless(`the commit changes nothing in the project's folder, ${projectFolder(ws)}/`)
}

/** What verify prints: the earlier pass it reused, or each step, then the verdict's line. */
export function gateText(data: unknown): string {
  const { reused } = data as { reused?: EarlierPass }
  if (reused)
    return `Reused job ${reused.job}'s pass on this tree (${reused.tree.slice(0, 9)}, ${reused.at}); --fresh runs the gate again.`
  return stepsText(data)
}
