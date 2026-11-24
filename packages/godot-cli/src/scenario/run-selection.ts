// Which scenarios scenario run plays: those it names, or the checks a change affects.

import { ToolError } from 'dev-runtime'

import { selectBesideNames } from '../change/select.ts'
import { targets } from '../change/targets.ts'
import type { Context } from '../core/operations.ts'
import type { ScenarioInput } from './plan.ts'

/**
 * The scenarios a run plays: those `input` names, or with --changed or --since the check scenarios
 * scenario affected names for that change; `none`, the pass line, when the change affects none.
 *
 * @throws ToolError INVALID_ARGUMENT for names beside a flag, or neither.
 */
export function scenariosToPlay(
  ctx: Context,
  input: ScenarioInput,
): { readonly names: readonly string[] } | { readonly none: string } {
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
  return selection.names.length > 0
    ? { names: selection.names }
    : { none: `PASS: no check scenario to play, ${selection.line}` }
}
