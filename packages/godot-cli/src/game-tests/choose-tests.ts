// Which tests a run plays on the checkout as it is now, or its result when there are none to play.

import type { Selection } from '../change/select.ts'
import { config } from '../core/config.ts'
import type { Context } from '../core/operations.ts'
import { requireVerdict, verdictData } from '../verdict/verdict.ts'
import { selectTests } from './select.ts'

/** What a run plays, with how it was picked, or the result of a run with nothing to play. */
export type Chosen =
  | Readonly<{ tests: readonly string[]; note?: string }>
  | Readonly<{ result: ReturnType<typeof verdictData> & { readonly note: string } }>

/**
 * The tests a run plays on the checkout as it is now: the named ones, or every one, narrowed to
 * those `selection` names.
 *
 * @param ctx - The operation's context.
 * @param names - The names.
 * @param selection - The selection.
 * @returns The tests, or the result of a selection by change that reaches none.
 * @throws ToolError NO_TESTS for a name matching no test, or a project with none.
 */
export function chooseTests(
  ctx: Context,
  names: readonly string[],
  selection: Selection<string> | undefined,
): Chosen {
  const policy = config(ctx.ws).tests
  const every = selectTests(ctx, names)
  const none = `no ${policy.suffix} GUT tests under ${policy.directory}/`
  // A selection by change that reaches none stands; a run of every test in a project with none
  // fails.
  const refusal = {
    note: `There are ${none}: write one there (a system's logic gets a GUT test), or run the scenarios that cover the change (scenario affected).`,
  }
  if (selection === undefined) {
    if (every.length === 0) requireVerdict({ noun: 'test', cases: [] }, 'NO_TESTS', refusal)
    return { tests: every }
  }
  const note = `ran ${selection.line}`
  if (selection.names.length > 0) return { tests: selection.names, note }
  const nothingToRun = every.length === 0 ? none : selection.line
  const verdict = requireVerdict({ noun: 'test', cases: [], nothingToRun }, 'NO_TESTS', refusal)
  return { result: { ...verdictData(verdict, []), note } }
}
