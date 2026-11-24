import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanEnv, git, ToolError, type Workspace } from 'dev-runtime'

import { baseOf } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { classDeclaration } from '../import/class-cache.ts'
import { concludingMerge } from '../setup/concluding-merge.ts'
import { engineRootFile } from '../verify/staged.ts'
import { goneReason } from './gone-reason.ts'
import {
  loadable,
  reached,
  referenceGraph,
  type ReferenceGraph,
  sourceOf,
} from './reference-graph.ts'
import { gutAddon } from './run.ts'

// Which tests a change can reach, so test --changed runs only those: each test reaches what it
// loads (reference-graph.ts), read from the working tree, which is what the tests load. Where the
// reach can't be settled from the files alone, every test runs.

/** A changed path and its git status letter (A, M, D, R, T, U); untracked files count as A. */
export interface Change {
  readonly path: string
  readonly status: string
}

/** The tests to run and why the rest don't; `tests` is undefined when every test runs. */
export interface TestReach {
  readonly tests?: readonly string[]
  readonly reason: string
  /** Changed files Godot reads that no test reaches. */
  readonly unreached?: readonly string[]
}

const showUnreached = 5

/**
 * How many of the tests a reach ran (or, given another verb, picked) and why the rest didn't, with
 * the changes no test loads.
 */
export function reachNote(reach: TestReach, every: number, verb = 'ran'): string {
  const ran =
    reach.tests === undefined
      ? `${verb} all ${every} tests: ${reach.reason}`
      : `${verb} ${reach.tests.length} of ${every} tests: ${reach.reason}`
  const unreached = reach.unreached ?? []
  return unreached.length > 0 ? `${ran}; no test loads ${unreached.join(', ')}` : ran
}

/** The class a script declares in its text, if any. */
const declared = (text: string | undefined) =>
  text === undefined ? undefined : classDeclaration.exec(text)?.[1]

function baseText(ws: Workspace, base: string, path: string): string | undefined {
  try {
    return git(ws.root, ['show', `${base}:${path}`])
  } catch {
    return undefined
  }
}

/** Whether a modified script declares another class_name than it did at the change's base. */
function classChanged(ws: Workspace, base: string, path: string): boolean {
  return declared(readFileSync(join(ws.root, path), 'utf8')) !== declared(baseText(ws, base, path))
}

/** Why a modified file the graph holds makes every test run: a new uid or class_name. */
function modifiedReason(ws: Workspace, base: string, path: string): string | undefined {
  if (path.endsWith('.uid')) return `${path} gives a new uid`
  return path.endsWith('.gd') && classChanged(ws, base, path)
    ? `${path} changes its class_name`
    : undefined
}

/**
 * The submodules (gitlinks) the checkout's index holds: a change to one changes every file in it at
 * once, which the change's paths don't list.
 */
const gitlinks = (ws: Workspace): ReadonlySet<string> =>
  new Set(
    git(ws.root, ['ls-files', '--stage', '-z'])
      .split('\0')
      .filter((line) => line.startsWith('160000 '))
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  )

/** Why one change makes every test run, if it does. */
function runsAll(
  ws: Workspace,
  graph: ReferenceGraph,
  change: Change,
  at: Readonly<{ base: string; submodules: () => ReadonlySet<string> }>,
): string | undefined {
  const { path, status } = change
  const { base } = at
  if (!path.includes('/') && engineRootFile.test(path))
    return `${path} is a project file every test reads`
  if (path.startsWith(gutAddon)) return `${path} is in GUT, which runs every test`
  if (at.submodules().has(path))
    return `${path} is a submodule, whose changed files the diff doesn't name`
  if (!['A', 'M'].includes(status)) return goneReason(ws, base, change)
  return status === 'M' && graph.has(sourceOf(path)) ? modifiedReason(ws, base, path) : undefined
}

/** A change: its files, and the commit they changed from (HEAD unless given). */
export interface ChangeSet {
  readonly changes: readonly Change[]
  readonly base?: string
}

/**
 * The tests among `tests` the change can reach: each test whose loads include a changed file. Every
 * test runs for a change to a project file, GUT or a submodule's commit, the deletion or rename of
 * a file a run could load, a new uid or class_name, or a change to what the autoloads and project
 * settings load.
 */
export function testReach(
  ws: Workspace,
  graph: ReferenceGraph,
  tests: readonly string[],
  { changes, base = 'HEAD' }: ChangeSet,
): TestReach {
  let submodules: ReadonlySet<string> | undefined
  const at = { base, submodules: () => (submodules ??= gitlinks(ws)) }
  for (const change of changes) {
    const reason = runsAll(ws, graph, change, at)
    if (reason !== undefined) return { reason }
  }
  const changed = [
    ...new Set(changes.map(({ path }) => sourceOf(path)).filter((path) => graph.has(path))),
  ]
  const everyTest = reached(graph, ['project.godot'])
  const shared = changed.find((path) => everyTest.has(path))
  if (shared !== undefined) return { reason: `${shared} loads with the autoloads` }
  const reaches = new Map(tests.map((test) => [test, reached(graph, [test])]))
  const selected = tests.filter((test) =>
    changed.some((path) => present(reaches.get(test), 'a reach set').has(path)),
  )
  const memo = new Map<string, boolean>()
  const unreached = changed.filter(
    (path) =>
      loadable(ws, path, memo) &&
      tests.every((test) => !present(reaches.get(test), 'a reach set').has(path)),
  )
  const named = changed.slice(0, showUnreached).join(', ')
  const more = changed.length > showUnreached ? ` and ${changed.length - showUnreached} more` : ''
  return {
    tests: selected,
    reason:
      changed.length === 0
        ? 'Godot loads none of the changed files'
        : `the other ${tests.length - selected.length} load none of ${named}${more}`,
    ...(unreached.length > 0 ? { unreached } : {}),
  }
}

/** Parses `git diff --name-status -z` output into changes. */
function parseStatus(text: string): Change[] {
  const fields = text.split('\0')
  const changes: Change[] = []
  for (let i = 0; i + 1 < fields.length; i += 2)
    if (fields[i] !== '')
      changes.push({
        status: present(fields[i], 'a status').charAt(0),
        path: present(fields[i + 1], 'a path'),
      })
  return changes
}

/**
 * What the commit changes (staged: the hook's index against HEAD) or the checkout (its tracked
 * changes against HEAD and its untracked files), renames as a deletion and an addition; undefined
 * when git can't say.
 */
function gateChanges(ws: Workspace, staged: boolean, base: string): Change[] | undefined {
  const index = process.env['GIT_INDEX_FILE']
  const proc = Bun.spawnSync(
    ['git', 'diff', '--name-status', '--no-renames', '-z', ...(staged ? ['--cached'] : [base])],
    {
      cwd: ws.root,
      env: { ...cleanEnv(), ...(staged && index !== undefined ? { GIT_INDEX_FILE: index } : {}) },
      stdout: 'pipe',
    },
  )
  if (proc.exitCode !== 0) return undefined
  const changes = parseStatus(proc.stdout.toString())
  if (staged) return changes
  const untracked = git(ws.root, ['ls-files', '-z', '--others', '--exclude-standard'])
  return [
    ...changes,
    ...untracked
      .split('\0')
      .filter(Boolean)
      .map((path) => ({ path, status: 'A' })),
  ]
}

/** Why an empty change reaches no test, and for the checkout's, how to cover its commits. */
function nothingChanged(staged: boolean, base: string): string {
  if (staged) return 'nothing is staged'
  if (base !== 'HEAD') return 'nothing changed since the merge base'
  return 'the checkout has no uncommitted change; test --since <branch> covers the commits since HEAD left that branch'
}

/**
 * Narrows the tests to those the staged or the checkout's change reaches: the checkout's from
 * `base` (a commit; HEAD unless given), its commits since and its uncommitted and new files. A
 * merge, or a change git can't list, runs them all.
 */
export function changeSelection(
  ws: Workspace,
  staged: boolean,
  base = 'HEAD',
): (tests: readonly string[]) => TestReach {
  return (tests) => {
    if (concludingMerge(ws)) return { reason: 'a merge is being committed' }
    const changes = gateChanges(ws, staged, base)
    if (changes === undefined) return { reason: 'git could not list the change' }
    if (changes.length === 0) return { tests: [], reason: nothingChanged(staged, base) }
    return testReach(ws, referenceGraph(ws), tests, { changes, base })
  }
}

/**
 * How test narrows the tests it found: to those the checkout's change reaches (--changed), or the
 * change since a commit (--since); undefined runs them all. Names, --changed and --since exclude
 * each other, though --changed with names, which it never narrows, stays allowed.
 */
export function testSelection(
  ws: Workspace,
  input: Readonly<{ names: readonly string[]; changed: boolean; since?: string | undefined }>,
): ((tests: readonly string[]) => TestReach) | undefined {
  const since = input.since === undefined || input.since === '' ? undefined : input.since
  if (since !== undefined && (input.changed || input.names.length > 0))
    throw new ToolError('INVALID_ARGUMENT', 'Give names, --changed or --since, not two of them.')
  if (since !== undefined) return changeSelection(ws, false, baseOf(ws, since))
  return input.changed && input.names.length === 0 ? changeSelection(ws, false) : undefined
}
