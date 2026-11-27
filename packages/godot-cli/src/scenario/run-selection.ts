// Which scenarios scenario run plays: those it names, or the checks a change affects, with why.

import { ToolError } from 'dev-runtime'

import { selectBesideNames } from '../change/select.ts'
import { targets } from '../change/targets.ts'
import type { Context } from '../core/operations.ts'
import type { PickedBy } from './affected-scenarios.ts'
import { affectedByReach } from './affected.ts'
import type { ScenarioInput } from './plan.ts'

/**
 * What a run by change picked: the selection's line ("2 of 5 check scenarios: …"), and how the
 * change picked each check (PickedBy), as scenario affected says of the same change.
 */
export type Selected = {
  readonly line: string
  readonly why: Readonly<Record<string, readonly PickedBy[]>>
}

/**
 * What a run plays: the scenarios it names or a change picked. A run by change carries `selected`,
 * and `none`, the nothing-ran line, when the change picked no check.
 */
export type ToPlay = {
  readonly names: readonly string[]
  readonly selected?: Selected
  readonly none?: string
}

/**
 * The scenarios a run plays: those `input` names, or with --changed or --since the check scenarios
 * scenario affected names for that change, with `selected` saying why each was picked (no pick, no
 * reason) and `none` when the change affects none.
 *
 * @throws ToolError INVALID_ARGUMENT for names beside a flag, or neither.
 */
export function scenariosToPlay(ctx: Context, input: ScenarioInput): ToPlay {
  const named = { given: input.names.length > 0, what: 'scenario names' }
  const selection = selectBesideNames(ctx, input, named, targets.checkScenarios)
  if (selection === undefined) {
    if (!named.given)
      throw new ToolError(
        'INVALID_ARGUMENT',
        'scenario run was given nothing to play: name a scenario or suite, or give --changed or --since REF for the check scenarios a change affects.',
      )
    return { names: input.names }
  }
  const { names, line } = selection
  if (names.length === 0)
    return { names, selected: { line, why: {} }, none: `no check scenario to play, ${line}` }
  const picks = new Map(
    affectedByReach(ctx, selection.reach).scenarios.map(({ name, why }) => [name, why]),
  )
  const why = Object.fromEntries(names.map((name) => [name, picks.get(name) ?? []]))
  return { names, selected: { line, why } }
}

/** `details` as an object to add a field to: its own fields, or itself under `details`. */
function detailsObject(details: unknown): object {
  if (details === null || details === undefined) return {}
  return typeof details === 'object' && !Array.isArray(details) ? details : { details }
}

/**
 * `error` with `selected` in its details, so a run by change that fails after selecting (refused in
 * planning, or failed in play) still says what it picked; its code, message and details stand.
 */
export function withSelected(error: unknown, selected: Selected | undefined): unknown {
  if (selected === undefined || !(error instanceof ToolError)) return error
  const details = { ...detailsObject(error.details), selected }
  return new ToolError(error.code, error.message, details, {
    cause: error,
    retryable: error.retryable,
  })
}
