// Selection by change: the targets an operation runs for --changed or --since, and its one line.

import type { Context } from '../core/operations.ts'
import { changeSet } from './change-set.ts'
import { changeSourceOf, noUncommitted, refuseNamedWith, type ChangeFlags } from './flags.ts'
import { listed, reachOf, type Reach } from './reach.ts'

/** What a target set is asked within: the operation's context and the change's reach. */
export type Scope = { readonly ctx: Context; readonly reach: Reach }

/**
 * What an operation selects by change: its candidates (every test, every check scenario), and the
 * paths each one reads, so a change to one of them selects it. `noun` names one ("test").
 */
export interface Targets<T> {
  readonly noun: string
  /**
   * Which changed paths select a candidate: those Godot loads (the default), or with 'kept' every
   * path the change keeps and each deleted one a kept file named, for targets read without Godot (a
   * formatter, a linter).
   */
  readonly paths?: 'loaded' | 'kept'
  candidates(scope: Scope): readonly T[]
  reads(candidate: T, scope: Scope): { has(path: string): boolean }
}

/**
 * The candidates a change selects and why the rest aren't; `line` says it in one line for the agent
 * ("1 of 2 tests: the other 1 is picked by none of items/torch.gd").
 */
export interface Selection<T> {
  readonly names: readonly T[]
  readonly reason: string
  readonly line: string
  readonly reach: Reach
}

/**
 * Why a reach of nothing selects nothing, in the flags' own words for an empty --changed.
 * @param ctx - The operation's context.
 * @param reach - The reach.
 * @returns Why a reach of nothing selects nothing, in the flags' own words for an empty.
 */
export function nothingReason(
  ctx: Context,
  reach: Extract<Reach, { readonly kind: 'empty' }>,
): string {
  const { set } = reach
  return set.paths.length === 0 && set.source.kind === 'uncommitted'
    ? noUncommitted(ctx.ws.root)
    : reach.reason
}

/**
 * The changed paths that select the targets' candidates: those Godot loads, or every one kept and
 * each deleted one Godot loads (one a kept file named).
 * @param scope - The scope.
 * @param scope.reach - The reach.
 * @param targets - The targets.
 * @returns The changed paths that select the targets' candidates.
 */
function askedPaths<T>({ reach }: Scope, targets: Targets<T>): string[] {
  const loaded = reach.kind === 'paths' ? reach.loaded : []
  const changes =
    targets.paths === 'kept'
      ? reach.set.paths.filter(
          (change) => change.difference !== 'deleted' || loaded.includes(change),
        )
      : loaded
  return changes.map((change) => change.path)
}

/**
 * The candidates one of the paths picks, and why the rest aren't picked: worded by selection, as a
 * path picks a check by its coverage or manifest entry as well as by what it loads.
 * @param scope - The scope.
 * @param targets - The targets.
 * @param every - The every.
 * @param paths - The paths.
 * @returns The candidates one of the paths picks, and why the rest aren't picked.
 */
function byPaths<T>(
  scope: Scope,
  targets: Targets<T>,
  every: readonly T[],
  paths: readonly string[],
) {
  const reads = every.map((candidate) => targets.reads(candidate, scope))
  const names = every.filter((_, at) => paths.some((path) => reads[at]?.has(path) === true))
  const unread = paths.filter((path) => reads.every((read) => !read.has(path)))
  const rest = every.length - names.length
  const ran =
    rest === 0
      ? `each is picked by one of ${listed(paths)}`
      : `the other ${rest} ${rest === 1 ? 'is' : 'are'} picked by none of ${listed(paths)}`
  const reason =
    unread.length > 0 ? `${ran}; no ${targets.noun} is picked by ${listed(unread)}` : ran
  return { names, reason }
}

/**
 * What a reach selects among the targets' candidates, with its reason and line.
 * @param scope - The scope.
 * @param targets - The targets.
 * @returns What a reach selects among the targets' candidates, with its reason and line.
 */
function selectionOf<T>(scope: Scope, targets: Targets<T>): Selection<T> {
  const { reach } = scope
  const every = targets.candidates(scope)
  const plural = `${targets.noun}s`
  if (reach.kind === 'everything')
    return {
      names: every,
      reason: reach.reason,
      line: `all ${every.length} ${plural}: ${reach.reason}`,
      reach,
    }
  const paths = askedPaths(scope, targets)
  const { names, reason } =
    reach.kind === 'empty' && paths.length === 0
      ? { names: [], reason: nothingReason(scope.ctx, reach) }
      : byPaths(scope, targets, every, paths)
  return { names, reason, line: `${names.length} of ${every.length} ${plural}: ${reason}`, reach }
}

/**
 * The targets the change the flags name selects: every one when the change reaches everything,
 * those reading a path it loads, or none, with why. Undefined when neither --changed nor --since
 * was given.
 *
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param targets - The targets.
 * @returns The targets the change the flags name selects.
 * @throws ToolError INVALID_ARGUMENT for both flags or a ref naming no commit, NOT_A_CHECKOUT or
 *   GIT_FAILED when git can't list the change.
 */
export function selectByChange<T>(
  ctx: Context,
  input: ChangeFlags,
  targets: Targets<T>,
): Selection<T> | undefined {
  const source = changeSourceOf(input)
  if (source === undefined) return undefined
  const reach = reachOf(ctx.ws, changeSet(ctx.ws, source))
  return selectionOf({ ctx, reach }, targets)
}

/**
 * SelectByChange for an operation that also takes names: names given beside a change flag are
 * refused, `what` saying what they are ("files", "scenario names").
 *
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param names - The names.
 * @param targets - The targets.
 * @returns What it gives, or none.
 * @throws ToolError INVALID_ARGUMENT for names beside a flag, else as selectByChange does.
 */
export function selectBesideNames<T>(
  ctx: Context,
  input: ChangeFlags,
  names: Readonly<{ given: boolean; what: string }>,
  targets: Targets<T>,
): Selection<T> | undefined {
  refuseNamedWith(names.given, input, names.what)
  return selectByChange(ctx, input, targets)
}
