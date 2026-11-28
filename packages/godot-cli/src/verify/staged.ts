import { relative } from 'node:path'

import { type Workspace } from 'dev-runtime'

import { changeSet } from '../change/change-set.ts'
import { type PathChange } from '../change/path-change.ts'
import { reachOfFiles } from '../change/reach.ts'
import { selectFiles } from '../checks/checks.ts'
import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { touchedPaths } from '../core/touched-paths.ts'

// The root files that configure the project's TypeScript checks (check tools).
const toolConfigFile =
  /^(?:\.fallow\/|(?:package\.json|bun\.lock|tsconfig\.json|vitest\.config\.ts|\.fallowrc\.json|\.oxlintrc\.json|\.oxfmtrc\.json)$)/u

// The files that pick the GDScript formatter's and linter's rules or version: the profile naming
// their commands, gdlint's config and the flake whose dev shell provides them.
const formatRuleFile = /(?:^|\/)(?:\.?gdlintrc|flake\.(?:nix|lock))$|^godot-dev\.json$/u

/**
 * The paths changes name: with `kept`, those a commit adds or changes (a rename's new path); else
 * every path a change touches, deletions and a rename's old path included.
 */
const namedPaths = (changes: readonly PathChange[], kept: boolean): string[] =>
  changes.flatMap((change) => {
    if (kept) return change.difference === 'deleted' ? [] : [change.path]
    return touchedPaths(change)
  })

/**
 * The staged paths, read from the index git gives (GIT_INDEX_FILE), which a partial commit (`git
 * commit -- paths`) makes apart from the checkout's. With `kept`, only those the commit adds or
 * changes, leaving out deletions.
 *
 * @throws ToolError from changeSet: NOT_A_CHECKOUT, GIT_FAILED.
 */
export function stagedPaths(ws: Workspace, kept = false): string[] {
  return namedPaths(changeSet(ws, { kind: 'staged' }).paths, kept)
}

/**
 * The paths a commit's gate judges file by file, or undefined when it judges the whole project: the
 * staged paths, and under a merge being committed also those whose text differs from a commit it
 * brings in (the branch's own changes, which have not yet met the incoming side's format and lint
 * rules), or the whole project when the merge changes those rules' files. The gate reads it in the
 * staged tree (onStagedTree), whose files hold the text the commit does.
 *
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
 * @throws ToolError from changeSet: NOT_A_CHECKOUT, GIT_FAILED.
 */
export function stagedSkipsEngine(ws: Workspace): boolean {
  const reach = reachOfFiles(ws, changeSet(ws, { kind: 'staged' }))
  return reach.kind === 'empty' && reach.set.paths.length > 0
}

/**
 * Whether the gate leaves the project's TypeScript alone: the files named, else under staged the
 * files staged, hold no path its checks read (typescript.sources and the root files that configure
 * them).
 */
export function skipsToolkit(
  ws: Workspace,
  input: Readonly<{ staged: boolean; files: readonly string[] }>,
): boolean {
  const named = input.files.map((path) => relative(ws.root, localPath(ws, path)))
  const paths = named.length > 0 ? named : input.staged ? stagedPaths(ws) : []
  if (paths.length === 0) return false
  const sources = (config(ws).typescript?.sources ?? []).map((source) =>
    relative(ws.root, localPath(ws, source)),
  )
  const read = (path: string) =>
    toolConfigFile.test(path) ||
    sources.some((source) => path === source || path.startsWith(`${source}/`))
  return !paths.some((path) => read(path))
}

/**
 * The files the gate formats and lints: under the commit hook (staged, no files named), only the
 * commit's paths still present (commitPaths), since the files it leaves alone passed at their own
 * commits.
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

/** Whether the gate skips the steps that run Godot: told to, or a staged change Godot never reads. */
export function skipsEngine(
  ws: Workspace,
  input: Readonly<{ noGodot: boolean; staged: boolean }>,
): boolean {
  return input.noGodot || (input.staged && stagedSkipsEngine(ws))
}
