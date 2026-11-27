import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

import { changeSet, cleanEnv, type PathChange, ToolError, type Workspace } from 'dev-runtime'

import { reachOfFiles } from '../change/reach.ts'
import { selectFiles } from '../checks/checks.ts'
import { config } from '../core/config.ts'
import { localPath, subfolderRefusal } from '../core/context.ts'
import { present } from '../core/narrow.ts'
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
 * rules), or the whole project when the merge changes those rules' files. The gate runs on the
 * staged tree (onStagedTree), so the working tree holds the text the commit does.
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

/** Git in the checkout, on the hook's index (GIT_INDEX_FILE) when it has one. */
function indexGit(ws: Workspace, args: readonly string[]) {
  const index = process.env['GIT_INDEX_FILE']
  return Bun.spawnSync(['git', ...args], {
    cwd: ws.root,
    env: { ...cleanEnv(), ...(index === undefined ? {} : { GIT_INDEX_FILE: index }) },
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

const patchArgs = ['diff', '--binary', '--no-color', '--no-ext-diff', '--ignore-submodules']

/** Puts the unstaged changes saved in a patch back on the working tree, or throws naming it. */
function restoreUnstaged(ws: Workspace, patch: string): void {
  const apply = () => indexGit(ws, ['apply', '--whitespace=nowarn', patch]).exitCode === 0
  // A step that wrote a file the patch touches leaves it unappliable: drop the write, apply again.
  if (apply() || (indexGit(ws, ['checkout', '--', '.']).exitCode === 0 && apply())) {
    rmSync(patch)
    return
  }
  throw new ToolError(
    'UNSTAGED_NOT_RESTORED',
    `The gate could not put back the unstaged changes it set aside: they are in ${patch}. Run \`git apply ${patch}\`, then delete it.`,
  )
}

/** Moves the paths from one root to the same paths under another, skipping those not there. */
function moveFiles(from: string, to: string, paths: readonly string[]): void {
  for (const path of paths) {
    if (!existsSync(join(from, path))) continue
    mkdirSync(dirname(join(to, path)), { recursive: true })
    renameSync(join(from, path), join(to, path))
  }
}

/** Runs the action with the unstaged changes to tracked files set aside in a patch under dir. */
async function withoutUnstaged<T>(ws: Workspace, dir: string, action: () => Promise<T>) {
  const diff = indexGit(ws, patchArgs)
  if (diff.exitCode !== 0 || diff.stdout.length === 0) return action()
  mkdirSync(dir, { recursive: true })
  const patch = join(dir, `${Date.now()}.patch`)
  writeFileSync(patch, diff.stdout)
  const reset = indexGit(ws, ['checkout', '--', '.'])
  try {
    if (reset.exitCode !== 0)
      throw new ToolError(
        'GIT_FAILED',
        `The gate could not set aside the unstaged changes to judge the staged tree: git checkout says ${reset.stderr.toString().trim()}. Stash them with \`git stash push --keep-index\`, commit again, then \`git stash pop\`.`,
        { args: ['checkout'] },
      )
    return await action()
  } finally {
    restoreUnstaged(ws, patch)
  }
}

/**
 * Runs the action on the staged tree: sets aside the working tree's unstaged changes to tracked
 * files in a patch, and the untracked files git doesn't ignore in a directory, both under the
 * checkout's state, so the checks read what the commit holds, and puts them back after. An
 * untracked .gitignore stays, so what it ignores stays ignored. What a killed gate left behind
 * stops the next until it is put back.
 *
 * @throws ToolError PROJECT_IN_SUBFOLDER for a project in a subfolder of its repository, before it
 *   touches anything; UNSTAGED_LEFT or UNTRACKED_LEFT for what a killed gate left, GIT_FAILED when
 *   git can't list or set aside the files, and UNSTAGED_NOT_RESTORED when it can't put them back.
 */
export async function onStagedTree<T>(ws: Workspace, action: () => Promise<T>): Promise<T> {
  if (ws.gitRoot === null) return action()
  // Git's patches name paths from the repository's root, or from the project under
  // diff.relative, so setting a subfolder project's edits aside could lose them (#295).
  const refusal = subfolderRefusal(ws, 'verify --staged')
  if (refusal) throw refusal
  const dir = join(ws.state, 'unstaged')
  const left = existsSync(dir) ? readdirSync(dir) : []
  if (left.length > 0)
    throw new ToolError(
      'UNSTAGED_LEFT',
      `A gate stopped before putting back the unstaged changes it set aside: run \`git apply ${join(dir, present(left[0], 'a patch file'))}\`, delete the patch, and commit again.`,
    )
  const aside = join(ws.state, 'untracked')
  if (existsSync(aside))
    throw new ToolError(
      'UNTRACKED_LEFT',
      `A gate stopped before putting back the untracked files it set aside: run \`cp -a ${aside}/. ${ws.root}/ && rm -r ${aside}\`, and commit again.`,
    )
  const others = indexGit(ws, ['ls-files', '--others', '--exclude-standard', '-z'])
  if (others.exitCode !== 0)
    throw new ToolError(
      'GIT_FAILED',
      `The gate could not list the untracked files to set aside: git ls-files says ${others.stderr.toString().trim()}. Run \`git status\` in ${ws.root} to see what git complains of, fix that, and commit again.`,
      { args: ['ls-files'] },
    )
  // An untracked .gitignore stays: moved aside, the files it ignores would show to the checks.
  const untracked = others.stdout
    .toString()
    .split('\0')
    .filter((path) => path !== '' && basename(path) !== '.gitignore')
  if (untracked.length === 0) return withoutUnstaged(ws, dir, action)
  try {
    moveFiles(ws.root, aside, untracked)
    return await withoutUnstaged(ws, dir, action)
  } finally {
    // A file a step wrote at an untracked path gives way to the one set aside.
    moveFiles(aside, ws.root, untracked)
    rmSync(aside, { recursive: true })
  }
}
