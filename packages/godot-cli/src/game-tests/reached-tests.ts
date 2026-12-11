// The tests merge plays: those a commit reaches since it left its target, as test --since picks them.

import { selectByChange } from '../change/select.ts'
import { targets } from '../change/targets.ts'
import { config } from '../core/config.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { selectTests } from './select.ts'

/**
 * The tests the checkout's HEAD reaches since it left `base` (their merge base), as test --since
 * picks them, and why, in one line; `note`, how a run of them reads ("ran 2 of 3 tests: ..."). None
 * when the profile runs a tests.command, which picks its own tests, or holds no test.
 * @param ctx - The operation's context.
 * @param base - The base.
 * @returns The tests the checkout's HEAD reaches since it left `base`.
 */
export function reachedTests(
  ctx: Context,
  base: string,
): { readonly tests: readonly string[]; readonly reason: string; readonly note?: string } {
  const policy = config(ctx.ws).tests
  if (policy.command !== undefined)
    return {
      tests: [],
      reason: `the profile's tests.command picks its own tests, so merge runs none: run godot-cli test in ${ctx.ws.root}`,
    }
  if (selectTests(ctx, []).length === 0)
    return { tests: [], reason: `no *${policy.suffix} under ${policy.directory}/` }
  const selection = present(selectByChange(ctx, { since: base }, targets.tests), 'a selection')
  return {
    tests: selection.names,
    reason: `the diff reaches ${selection.line}`,
    note: `ran ${selection.line}`,
  }
}
