// Which tests a run plays: the named ones, or every one under the tests directory.

import { basename } from 'node:path'

import { files, ToolError } from 'dev-runtime'

import { config } from '../core/config.ts'
import { baseOf } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { changeSelection, reachNote } from './reach.ts'

/** Every test: each file under the tests directory, at any depth, ending in the suffix. */
function everyTest(ctx: Context): string[] {
  const policy = config(ctx.ws).tests
  return files(ctx.ws)
    .filter((p) => p.startsWith(policy.directory + '/') && p.endsWith(policy.suffix))
    .toSorted()
}

/**
 * The tests' paths: the named ones, once each, or every one. A name is a test's file name, with or
 * without its suffix (snapshot_buffer, snapshot_buffer_test.gd), its path, or a folder's path under
 * the tests directory for every test under it; one matching no test stops with NO_TESTS.
 */
export function selectTests(ctx: Context, names: readonly string[]): string[] {
  const policy = config(ctx.ws).tests
  const every = everyTest(ctx)
  if (names.length === 0) return every
  const named = names.flatMap((name) => {
    const path = name.replace(/\/+$/u, '')
    const file = path.endsWith(policy.suffix)
      ? path
      : path.replace(/(?:_test)?\.gd$/u, '').replace(/_test$/u, '') + policy.suffix
    const matched = every.filter((p) =>
      path === policy.directory || path.startsWith(policy.directory + '/')
        ? p === path || p.startsWith(path + '/')
        : basename(p) === file,
    )
    if (matched.length === 0)
      throw new ToolError(
        'NO_TESTS',
        `${name} matches no *${policy.suffix} under ${policy.directory}/: name a test by its file name or path, or a folder under ${policy.directory}/, or use --changed.`,
      )
    return matched
  })
  return [...new Set(named)]
}

/**
 * The tests the checkout's HEAD reaches since it left `base` (their merge base), as test --since
 * picks them, and why, in one line; `note`, how a run of them reads ("ran 2 of 3 tests: ..."). None
 * when the profile runs a tests.command, which picks its own tests, or holds no test.
 */
export function reachedTests(
  ctx: Context,
  base: string,
): { readonly tests: readonly string[]; readonly reason: string; readonly note?: string } {
  const policy = config(ctx.ws).tests
  if (policy.command !== undefined)
    return {
      tests: [],
      reason: `the profile's tests.command picks its own tests, so merge runs none: run godot-dev test in ${ctx.ws.root}`,
    }
  const every = selectTests(ctx, [])
  if (every.length === 0)
    return { tests: [], reason: `no *${policy.suffix} under ${policy.directory}/` }
  const reach = changeSelection(ctx.ws, false, baseOf(ctx.ws, base))(every)
  return {
    tests: reach.tests ?? every,
    reason: reachNote(reach, every.length, 'the diff reaches'),
    note: reachNote(reach, every.length),
  }
}
