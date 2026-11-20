// The gate's passes: which options a verify's pass key holds, and which earlier pass covers a
// verify, so a gate on a tree that passed returns at once.

import { relative } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { isSteps, renderSteps } from '../core/render.ts'
import { verifySteps } from '../core/verify-steps.ts'
import { earlierPass, gitTree, keepPass, passKey, type EarlierPass } from './passes.ts'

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

/** What verify prints: the earlier pass it reused, or each step, then the verdict. */
export function gateText(data: unknown): string {
  const { verdict, steps, reused } = data as {
    verdict: string
    steps: unknown
    reused?: EarlierPass
  }
  const report = reused
    ? `Reused job ${reused.job}'s pass on this tree (${reused.tree.slice(0, 9)}, ${reused.at}); --fresh runs the gate again.`
    : isSteps(steps)
      ? renderSteps(steps)
      : ''
  return `${report === '' ? '' : `${report}\n`}${verdict}`
}
