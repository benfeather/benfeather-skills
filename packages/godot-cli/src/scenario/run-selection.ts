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
 * The scenarios a run plays: those `input` names, or with --changed or --since the check scenarios
 * scenario affected names for that change, with `selected` saying why each was picked; `none`, the
 * pass line, when the change affects none.
 *
 * @throws ToolError INVALID_ARGUMENT for names beside a flag, or neither.
 */
export function scenariosToPlay(
  ctx: Context,
  input: ScenarioInput,
): { readonly names: readonly string[]; readonly selected?: Selected } | { readonly none: string } {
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
  if (selection.names.length === 0) return { none: `no check scenario to play, ${selection.line}` }
  const picks = new Map(
    affectedByReach(ctx, selection.reach).scenarios.map(({ name, why }) => [name, why]),
  )
  const why = Object.fromEntries(selection.names.map((name) => [name, picks.get(name) ?? []]))
  return { names: selection.names, selected: { line: selection.line, why } }
}
