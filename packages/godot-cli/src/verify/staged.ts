import { type Workspace } from '@benfeather-skills/engine-runtime'

import { changeSet } from '../change/change-set.ts'
import { type PathChange } from '../change/path-change.ts'
import { reachOfFiles } from '../change/reach.ts'
import { selectFiles } from '../checks/checks.ts'
import { touchedPaths } from '../core/touched-paths.ts'

// The files that pick the GDScript formatter's and linter's rules or version: the profile naming
// their commands, gdlint's config and the flake whose dev shell provides them.
const formatRuleFile = /(?:^|\/)(?:\.?gdlintrc|flake\.(?:nix|lock))$|^godot-cli\.json$/u

/**
 * The paths changes name: with `kept`, those a commit adds or changes (a rename's new path); else
 * every path a change touches, deletions and a rename's old path included.
 * @param changes - The changes.
 * @param kept - What is kept.
 * @returns The paths changes name.
 */
const namedPaths = (changes: readonly PathChange[], kept: boolean): string[] =>
  changes.flatMap((change) => {
    if (kept) return change.difference === 'deleted' ? [] : [change.path]
    return touchedPaths(change)
  })

/**
 * The paths a commit's gate judges file by file, or undefined when it judges the whole project: the
 * staged paths, and under a merge being committed also those whose text differs from a commit it
 * brings in (the branch's own changes, which have not yet met the incoming side's format and lint
 * rules), or the whole project when the merge changes those rules' files. The gate reads it in the
 * staged tree (onStagedTree), whose files hold the text the commit does.
 *
 * @param ws - The checkout.
 * @param kept - What is kept.
 * @returns The paths a commit's gate judges file by file, or undefined when it judges the whole
 *   project.
 * @throws ToolError from changeSet: NOT_A_CHECKOUT, GIT_FAILED.
 */
export function commitPaths(ws: Workspace, kept = false): string[] | undefined {
  const set = changeSet(ws, { kind: 'staged' })
  const staged = namedPaths(set.paths, kept)
  if (set.merging.length === 0) return staged
  if (namedPaths(set.paths, false).some((path) => formatRuleFile.test(path))) return undefined
  const paths = new Set(staged)
  for (const head of set.merging) {
    const own = changeSet(ws, { kind: 'between', from: head, to: 'worktree' })
    for (const path of namedPaths(own.paths, kept)) paths.add(path)
  }
  return [...paths]
}

/**
 * Whether the staged change leaves what Godot runs alone: something is staged, and what its files
 * reach is nothing (reachOfFiles). A merge being committed is judged by its staged files too,
 * though reachOf says it reaches everything: its staged change is what Godot would load anew.
 *
 * @param ws - The checkout.
 * @returns Whether the staged change leaves what Godot runs alone.
 * @throws ToolError from changeSet: NOT_A_CHECKOUT, GIT_FAILED.
 */
export function stagedSkipsEngine(ws: Workspace): boolean {
  const reach = reachOfFiles(ws, changeSet(ws, { kind: 'staged' }))
  return reach.kind === 'empty' && reach.set.paths.length > 0
}

/**
 * The files the gate formats and lints: under the commit hook (staged, no files named), only the
 * commit's paths still present (commitPaths), since the files it leaves alone passed at their own
 * commits.
 * @param ws - The checkout.
 * @param input - The input.
 * @returns The files the gate formats and lints.
 */
export function checkedFiles(
  ws: Workspace,
  input: Readonly<{ files: readonly string[]; changed: boolean; staged: boolean }>,
): string[] {
  const staged = input.staged && input.files.length === 0 ? commitPaths(ws, true) : undefined
  if (staged === undefined || staged.length === 0) return selectFiles(ws, input)
  const set = new Set(staged)
  return selectFiles(ws, { changed: false }, (p) => set.has(p))
}

/**
 * Whether the gate skips the steps that run Godot: told to, or a staged change Godot never reads.
 * @param ws - The checkout.
 * @param input - The input.
 * @returns Whether the gate skips the steps that run Godot.
 */
export function skipsEngine(
  ws: Workspace,
  input: Readonly<{ noGodot: boolean; staged: boolean }>,
): boolean {
  return input.noGodot || (input.staged && stagedSkipsEngine(ws))
}
