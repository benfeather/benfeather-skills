// An operation's spill: the files it changed beyond the outputs it was asked to
// write, from a change set between the checkout's marks before and after it. Saving one scene,
// Godot's editor also saves each resource it holds as edited, a newer one in its own format, and an
// import rewrites sidecars, so mcp call, import and setup name each such file rather than leave an
// agent to find it with git.
import { relative } from 'node:path'

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { inRepository } from '../change/change-git.ts'
import { changeSet } from '../change/change-set.ts'
import { mark } from '../change/mark.ts'

/** The field a result, or a failure's details, carries its spill in. */
const field = 'alsoChanged'

/** Files Godot writes beside a target: a script's or shader's uid, an asset's import settings. */
const sidecars = ['.uid', '.import']

/**
 * Whether a path is one asked for, its sidecar, or under an asked folder.
 * @param path - The path.
 * @param targets - The targets.
 * @returns Whether a path is one asked for, its sidecar, or under an asked folder.
 */
function asked(path: string, targets: readonly string[]): boolean {
  return targets.some(
    (target) =>
      path === target ||
      path.startsWith(`${target}/`) ||
      sidecars.some((sidecar) => path === `${target}${sidecar}`),
  )
}

/**
 * The paths changed since `before`, by their place in the checkout, that no target accounts for.
 * @param ws - The checkout.
 * @param before - The state before.
 * @param targets - The targets.
 * @returns The paths changed since `before`, by their place in the checkout, that no target
 *   accounts for.
 */
function spillSince(
  ws: Workspace,
  before: ReturnType<typeof mark>,
  targets: readonly string[],
): string[] {
  const own = [relative(ws.root, ws.state), ...targets]
  return changeSet(ws, { kind: 'between', from: before, to: 'worktree' })
    .paths.map((change) => change.path)
    .filter((path) => !asked(path, own))
}

/**
 * A failure that carries the spill in its details beside its own.
 * @param error - The error.
 * @param spill - The spill.
 * @returns A failure that carries the spill in its details beside its own.
 */
function withDetails(error: Readonly<ToolError>, spill: readonly string[]): ToolError {
  const details = typeof error.details === 'object' ? error.details : { details: error.details }
  return new ToolError(
    error.code,
    error.message,
    { ...details, [field]: spill },
    { cause: error.cause, retryable: error.retryable },
  )
}

/**
 * Runs `act` and adds its spill to what it answers: each file that changed while it ran, a file
 * restored to its committed state among them, beyond the targets, their .uid and .import sidecars,
 * anything under a target folder and godot-cli's own state. Nothing spilled adds nothing; a failure
 * it throws carries a spill in its details.
 *
 * @param ws - The checkout `act` changes: one in a subfolder of its repository lists its spill from
 *   its own root, and one in no repository tells none.
 * @param targets - The paths `act` was asked to write, from the checkout's root.
 * @param act - The work to watch.
 * @returns What `act` answers, with `alsoChanged` listing its spill when there is one.
 */
export async function withSpill<T extends object>(
  ws: Workspace,
  targets: readonly string[],
  act: () => Promise<T>,
): Promise<T & { readonly alsoChanged?: readonly string[] }> {
  if (!inRepository(ws)) return act()
  const before = mark(ws)
  try {
    const answer = await act()
    const spill = spillSince(ws, before, targets)
    return spill.length === 0 ? answer : { ...answer, [field]: spill }
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    const spill = spillSince(ws, before, targets)
    throw spill.length === 0 ? error : withDetails(error, spill)
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A result or a failure's details split for text: the rest, and the spill's own lines ("also
 * changed: N files" and each path), none when nothing spilled.
 * @param value - The value.
 * @returns A result or a failure's details split for text.
 */
export function splitSpill(value: unknown): { readonly rest: unknown; readonly lines: string[] } {
  const spill: unknown = isRecord(value) ? value[field] : undefined
  if (!isRecord(value) || !Array.isArray(spill)) return { rest: value, lines: [] }
  const rest = Object.fromEntries(Object.entries(value).filter(([key]) => key !== field))
  const paths = spill.map(String)
  const count = `${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'}`
  return { rest, lines: [`also changed: ${count}`, ...paths.map((path) => `  ${path}`)] }
}
