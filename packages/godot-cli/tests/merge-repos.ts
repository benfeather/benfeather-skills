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
  // The gate merge runs in a worktree whose branch holds master already, and the smoke suite after
  // it: logs its arguments.
  repo.write(
    'godot-dev',
    '#!/bin/sh\necho "$*" >> "$FAKE_GATE_LOG"\n[ "$1" = scenario ] && exit "${FAKE_SMOKE_EXIT:-0}"\nexit "${FAKE_GATE_EXIT:-0}"\n',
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

/** Merges branch agent (or input's branch) into the main checkout. */
export const merge = (
  r: Repos,
  input: Readonly<Record<string, unknown>> = {},
  extra: Readonly<Record<string, string>> = {},
): Promise<Result> => inProcess(r.root, 'merge', { branch: 'agent', ...input }, r.env(extra))
/** Each run of the worktree's godot-dev, as its arguments. */
export const gateRuns = (r: Repos): string[] => {
  const log = join(r.f.dir, 'verify.log')
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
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
