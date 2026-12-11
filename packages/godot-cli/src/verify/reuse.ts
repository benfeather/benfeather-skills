// The gate's passes: which options a verify's pass key holds, and which earlier pass covers a
// verify, so a gate on a tree that passed returns at once.

import { relative } from 'node:path'

import { type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { changeSet } from '../change/change-set.ts'
import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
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

/**
 * The project's steps as a pass key holds them: a step added or retargeted judges anew.
 * @returns The project's steps as a pass key holds them.
 */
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

/**
 * The gate's options that pick its steps: the files named, the changed set's base, and the rest.
 * @param ws - The checkout.
 * @param input - The input.
 * @returns The gate's options that pick its steps.
 */
function gateOptions(ws: Workspace, input: GateOptions) {
  const commit = input.staged && ws.gitRoot !== null ? changeSet(ws, { kind: 'staged' }) : undefined
  const head = input.changed || input.staged ? (gitTree(ws, ['rev-parse', 'HEAD']) ?? null) : null
  return {
    files: input.files.map((path) => relative(ws.root, localPath(ws, path))).toSorted(),
    changed: input.changed,
    head,
    noGodot: input.noGodot,
    staged: input.staged,
    scenarios: [...input.scenarios].toSorted(),
    steps: projectSteps(),
    ...(commit === undefined ? {} : { merging: commit.merging }),
  }
}

/**
 * The gate's reuse: the earlier pass on this tree (its own options', or a full gate's, which covers
 * any gate that plays no scenario), unless `fresh`, and `keep` to record this run's pass.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param snapshot - The snapshot.
 * @returns The gate's reuse.
 */
export function gateReuse(
  ctx: Context,
  input: GateOptions,
  snapshot?: Readonly<{ source: Workspace; object: string }>,
): { earlier?: EarlierPass; keep: () => void } {
  const key = passKey(ctx, 'verify', gateOptions(ctx.ws, input), snapshot?.object)
  if (key === undefined) return { keep: () => {} }
  const keys = input.scenarios.length === 0 ? [key, { ...key, options: fullGate() }] : [key]
  const earlier = input.fresh === true ? undefined : earlierPass(snapshot?.source ?? ctx.ws, keys)
  return {
    ...(earlier === undefined ? {} : { earlier }),
    keep: () => {
      keepPass(
        snapshot === undefined ? ctx : { ...ctx, ws: snapshot.source },
        key,
        undefined,
        snapshot?.object,
      )
    },
  }
}

/**
 * A gate that returns an earlier pass on this tree: it ran no step, and its verdict says so and why
 * (nothing ran, standing on that pass).
 * @param earlier - The earlier.
 * @returns A gate that returns an earlier pass on this tree.
 */
export function reusedPass(earlier: EarlierPass): VerdictData & {
  reused: EarlierPass
  steps: []
} {
  const run = { noun: 'step', cases: [], nothingToRun: `job ${earlier.job} passed this tree` }
  return { ...verdictData(verdictOf(run), run.cases), reused: earlier, steps: [] }
}

/**
 * What verify prints: the earlier pass it reused, or each step, then the verdict's line.
 * @param data - The data.
 * @returns What verify prints.
 */
export function gateText(data: unknown): string {
  const reused = z
    .object({ reused: z.object({ job: z.string(), tree: z.string(), at: z.string() }) })
    .safeParse(data).data?.reused
  if (reused)
    return `Reused job ${reused.job}'s pass on this tree (${reused.tree.slice(0, 9)}, ${reused.at}); --fresh runs the gate again.`
  return stepsText(data)
}
