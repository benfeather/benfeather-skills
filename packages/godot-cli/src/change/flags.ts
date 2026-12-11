// The change flags every operation that selects by change takes: --changed and --since REF.

import { ToolError } from '@benfeather-skills/engine-runtime'

import { type ChangeSource } from './change-set.ts'

/** --changed (the uncommitted change, untracked files included) and --since REF. */
export type ChangeFlags = Readonly<{ changed?: boolean | undefined; since?: string | undefined }>

/**
 * The change the flags name: the uncommitted change for --changed, the change since HEAD left REF
 * (their merge base to the working tree, uncommitted work included) for --since; none without
 * either, and an empty --since counts as none.
 *
 * @param flags - The flags.
 * @returns The change the flags name.
 * @throws ToolError INVALID_ARGUMENT for both.
 */
export function changeSourceOf(flags: ChangeFlags): ChangeSource | undefined {
  const since = flags.since === '' ? undefined : flags.since
  if (since !== undefined && flags.changed === true)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `--changed and --since ${since} were both given, and they name different changes: give --changed for the uncommitted change, or --since ${since} for everything since HEAD left ${since}, uncommitted work included.`,
    )
  if (since !== undefined) return { kind: 'since', ref: since }
  return flags.changed === true ? { kind: 'uncommitted' } : undefined
}

/**
 * Refuses names given beside a change flag, as the flags pick the names themselves; `what` says
 * what the names are ("files", "scenario names").
 *
 * @param named - What it is named.
 * @param flags - The flags.
 * @param what - What it is, as a message names it.
 * @throws ToolError INVALID_ARGUMENT when both are given.
 */
export function refuseNamedWith(named: boolean, flags: ChangeFlags, what: string): void {
  if (named && changeSourceOf(flags) !== undefined)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `${what} were given beside --changed or --since, which pick ${what} themselves: give ${what}, --changed or --since REF, not two of them.`,
    )
}

/**
 * The words for an empty uncommitted change, naming --since for committed work.
 * @param root - The root folder.
 * @returns The words for an empty uncommitted change, naming.
 */
export const noUncommitted = (root: string): string =>
  `no uncommitted changes in ${root}: use --since REF for the work committed since HEAD left REF (--since master)`
