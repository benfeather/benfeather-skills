// The coordinator's merge (master's tests/tools/merge_test.sh): real repositories, a bare origin,
// and a locked agent worktree outside the checkout, as under ~/.t3/worktrees/.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { type Result, git } from 'dev-runtime'

import { fakeGh, type FakeGh } from './fake-gh.ts'
import { fakes, stopEditors, type Fakes } from './fakes.ts'
import { fixture } from './fixtures.ts'
import { inProcess } from './in-process.ts'

/** The PR template merge fills, copied from this checkout into each main checkout. */
export const prTemplate = '.github/pull_request_template.md'
/** A project's PR template in the shape merge fills. */
export const mergeTemplate = join(import.meta.dirname, 'merge-template.md')

/** Undoes each repos() on the test's end, newest first. */
export const cleanup: (() => void)[] = []

export interface Repos {
  readonly root: string
  readonly wt: string
  readonly origin: string
  readonly into: string
  readonly f: Readonly<Fakes>
  readonly gh: FakeGh
  readonly env: (extra?: Readonly<Record<string, string>>) => Record<string, string | undefined>
}

/** The parts of merge's report these tests read. */
export interface MergeData {
  state: string
  update: { state: string; to?: string } | null
  pr: { number: number; url: string; created: boolean; rewritten: boolean } | null
  refresh: { import?: unknown; editor?: unknown } | null
  pushed: unknown
  removed: unknown
  closed: readonly number[]
  next: string | null
}

/**
 * A main checkout pushed to a bare origin, a locked agent worktree on branch agent, and a fake gh
 * on PATH whose pull requests merge into that origin.
 */
export function repos(): Repos {
  const f = fakes()
  const repo = fixture({
    'project.godot': 'config_version=5\n',
    'game/a.gd': 'extends Node\n',
    [prTemplate]: readFileSync(mergeTemplate, 'utf8'),
  })
  const root = repo.ws.root
  cleanup.push(f.close, repo.close, () => {
    stopEditors(root)
  })
  // The godot-dev merge runs in the worktree, for its gate, its GUT tests and its scenarios: logs
  // its arguments. The gate exits FAKE_GATE_EXIT and the scenarios FAKE_SMOKE_EXIT; each first
  // runs FAKE_GATE_DOES, FAKE_TEST_DOES or FAKE_SMOKE_DOES, a shell command, in the worktree,
  // failing when it does. merge-tests runs through the real CLI given REAL_GODOT_DEV, prints
  // FAKE_TEST_RESULT and fails given that, and else passes having picked no test.
  repo.write(
    'godot-dev',
    [
      '#!/bin/sh',
      'echo "$*" >> "$FAKE_GATE_LOG"',
      'case "$1" in',
      '  verify) does=$FAKE_GATE_DOES; code=${FAKE_GATE_EXIT:-0} ;;',
      '  scenario) does=$FAKE_SMOKE_DOES; code=${FAKE_SMOKE_EXIT:-0} ;;',
      '  merge-tests)',
      '    [ -n "$FAKE_TEST_RESULT" ] && { echo "$FAKE_TEST_RESULT"; exit 1; }',
      '    [ -n "$REAL_GODOT_DEV" ] && exec $REAL_GODOT_DEV "$@"',
      '    does=$FAKE_TEST_DOES; code=0',
      `    echo '${JSON.stringify({ version: 1, ok: true, operation: 'merge-tests', jobId: null, data: { tests: [], reason: 'the stand-in picks none' }, error: null })}' ;;`,
      'esac',
      '[ -z "$does" ] || sh -c "$does" || exit 1',
      'exit "$code"',
      '',
    ].join('\n'),
  )
  chmodSync(join(root, 'godot-dev'), 0o755)
  // Merge is an extension the profile turns on, so a CLI run in the checkout has it too.
  const profile = JSON.parse(readFileSync(join(root, 'godot-dev.json'), 'utf8')) as object
  repo.write('godot-dev.json', JSON.stringify({ ...profile, extensions: ['godot-dev/merge'] }))
  git(root, ['add', 'godot-dev', 'godot-dev.json'])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Fake gate'])
  const origin = join(f.dir, 'origin.git')
  git(f.dir, ['init', '-q', '--bare', origin])
  const into = git(root, ['branch', '--show-current'])
  git(root, ['remote', 'add', 'origin', origin])
  git(root, ['push', '-q', '-u', 'origin', into])
  const wt = join(f.dir, 'worktrees/agent')
  git(root, ['worktree', 'add', '-q', '-b', 'agent', wt])
  git(root, ['worktree', 'lock', wt])
  // Set up, as merge requires: no LFS pointers, and an import cache.
  mkdirSync(join(wt, '.godot'))
  const gh = fakeGh(f.dir, origin, into)
  const gate = { FAKE_GATE_LOG: join(f.dir, 'verify.log'), GODOT_DEV_SELF: join(wt, 'godot-dev') }
  return { root, wt, origin, into, f, gh, env: (extra) => f.env({ ...gh.env, ...gate, ...extra }) }
}

export function commit(dir: string, path: string, text: string, message = `Change ${path}`): void {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
  git(dir, ['add', path])
  git(dir, ['commit', '-qm', message])
}

/** Commits on the main checkout's branch and pushes it, as another PR landing would. */
export function land(r: Repos, path: string, text: string): void {
  commit(r.root, path, text)
  git(r.root, ['push', '-q', 'origin', r.into])
}

/** The pull request fields merge writes from, for its first run on a branch. */
export const pr = {
  closes: [34],
  title: 'Land agent',
  summary: 'agent\n  lands',
  before: 'the test fails',
  after: 'the test passes',
  playtest: 'run --dev and shoot',
  door: 'two-way',
  blastRadius: 'tools',
} as const

/**
 * Merges branch agent (or input's branch) into the main checkout, with `extra` in its environment;
 * a variable given as undefined is left out of it.
 */
export const merge = (
  r: Repos,
  input: Readonly<Record<string, unknown>> = {},
  extra: Readonly<Record<string, string | undefined>> = {},
): Promise<Result> => {
  const set = Object.fromEntries(
    Object.entries(extra).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
  )
  return inProcess(r.root, 'merge', { branch: 'agent', ...input }, { ...r.env(set), ...extra })
}
/**
 * Each gh command line merge ran but its lookups (gh repo view for the default branch it refuses as
 * a source, gh pr list for the branch's PR), in order: what it did on GitHub.
 */
export const ghCalls = (r: Repos): string[][] =>
  r.gh
    .calls()
    .filter(
      ([noun, verb]) => !(`${noun} ${verb}` === 'repo view' || `${noun} ${verb}` === 'pr list'),
    )
/** Each run of the worktree's godot-dev but its GUT step, as its arguments. */
export const gateRuns = (r: Repos): string[] => {
  const log = join(r.f.dir, 'verify.log')
  const runs = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  return runs.filter((run) => !run.startsWith('merge-tests '))
}
/** Gives the main checkout's branch a second integration branch, spec, held by its own worktree. */
export function integration(r: Repos): string {
  git(r.root, ['branch', 'spec'])
  git(r.root, ['push', '-q', '-u', 'origin', 'spec'])
  const path = join(r.f.dir, 'worktrees/spec')
  git(r.root, ['worktree', 'add', '-q', path, 'spec'])
  return path
}

export const originTip = (r: Repos): string => git(r.origin, ['rev-parse', r.into])
export const branchExists = (r: Repos): boolean =>
  Bun.spawnSync(['git', 'rev-parse', '--verify', '--quiet', 'refs/heads/agent'], { cwd: r.root })
    .exitCode === 0
