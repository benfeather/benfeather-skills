// Which scenarios scenario run plays: those it names, or the checks a change affects, with why.

import { detailsObject, ToolError } from '@benfeather-skills/engine-runtime'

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
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The scenarios a run plays.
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
  // Each name the change selected is a scenario its reach affects, with why.
  const picked = affectedByReach(ctx, selection.reach).scenarios.filter(({ name }) =>
    names.includes(name),
  )
  const why = Object.fromEntries(picked.map(({ name, why: reasons }) => [name, reasons]))
  return { names, selected: { line, why } }
}

/**
 * `error` with `selected` in its details, so a run by change that fails after selecting (refused in
 * planning, or failed in play) still says what it picked; its code, message and details stand.
 * @param error - The error.
 * @param selected - The selected.
 * @returns What it gives.
 */
export function withSelected(error: unknown, selected: Selected | undefined): unknown {
  if (selected === undefined || !(error instanceof ToolError)) return error
  const details = { ...detailsObject(error.details), selected }
  return new ToolError(error.code, error.message, details, {
    cause: error,
    retryable: error.retryable,
  })
}
