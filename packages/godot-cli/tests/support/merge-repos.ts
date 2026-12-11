// merge check's repositories: a main checkout and a locked agent worktree outside it, as under
// ~/.t3/worktrees/.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { type Result, git } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { fakes, stopEditors, type Fakes } from './fakes.ts'
import { fixture } from './fixtures.ts'
import { inProcess } from './in-process.ts'

/** Undoes each repos() on the test's end, newest first. */
export const cleanup: (() => void)[] = []

export interface Repos {
  readonly root: string
  readonly wt: string
  readonly into: string
  readonly f: Readonly<Fakes>
  readonly env: (extra?: Readonly<Record<string, string>>) => Record<string, string | undefined>
}

/** The parts of merge check's report these tests read. */
export const mergeData = z.looseObject({
  update: z
    .looseObject({ state: z.string(), from: z.string(), to: z.string(), target: z.string() })
    .nullable(),
  checked: z.string().nullable(),
  jobs: z.array(z.string()),
  evidence: z.array(z.looseObject({ item: z.string(), kind: z.string(), copiedTo: z.string() })),
})
/** The parts of merge check's report these tests read. */
export type MergeData = z.infer<typeof mergeData>

/**
 * A main checkout and a locked agent worktree on branch agent, set up as merge check needs.
 * @returns A main checkout and a locked agent worktree on branch agent, set up as merge check
 *   needs.
 */
export function repos(): Repos {
  const f = fakes()
  const repo = fixture({
    'project.godot': 'config_version=5\n',
    'game/a.gd': 'extends Node\n',
  })
  const root = repo.ws.root
  cleanup.push(f.close, repo.close, () => {
    stopEditors(root)
  })
  // The godot-cli merge runs in the worktree, for its gate, its GUT tests and its scenarios: logs
  // its arguments. The gate exits FAKE_GATE_EXIT and the scenarios FAKE_SMOKE_EXIT; each first
  // runs FAKE_GATE_DOES, FAKE_TEST_DOES or FAKE_SMOKE_DOES, a shell command, in the worktree,
  // failing when it does. merge-tests runs through the real CLI given REAL_GODOT_CLI, prints
  // FAKE_TEST_RESULT and fails given that, and else passes having picked no test.
  repo.write(
    'godot-cli',
    [
      '#!/bin/sh',
      'echo "$*" >> "$FAKE_GATE_LOG"',
      'case "$1" in',
      '  verify) does=$FAKE_GATE_DOES; code=${FAKE_GATE_EXIT:-0} ;;',
      '  scenario) does=$FAKE_SMOKE_DOES; code=${FAKE_SMOKE_EXIT:-0} ;;',
      '  merge-tests)',
      '    [ -n "$FAKE_TEST_RESULT" ] && { echo "$FAKE_TEST_RESULT"; exit 1; }',
      '    [ -n "$REAL_GODOT_CLI" ] && exec $REAL_GODOT_CLI "$@"',
      '    does=$FAKE_TEST_DOES; code=0',
      `    echo '${JSON.stringify({ version: 1, ok: true, operation: 'merge-tests', jobId: null, data: { tests: [], reason: 'the stand-in picks none' }, error: null })}' ;;`,
      'esac',
      '[ -z "$does" ] || sh -c "$does" || exit 1',
      'exit "$code"',
      '',
    ].join('\n'),
  )
  chmodSync(join(root, 'godot-cli'), 0o755)
  // Merge is an extension the profile turns on, so a CLI run in the checkout has it too.
  const profile = z
    .looseObject({})
    .parse(JSON.parse(readFileSync(join(root, 'godot-cli.json'), 'utf8')))
  repo.write('godot-cli.json', JSON.stringify({ ...profile, extensions: ['godot-cli/merge'] }))
  git(root, ['add', 'godot-cli', 'godot-cli.json'])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Fake gate'])
  const into = git(root, ['branch', '--show-current'])
  const wt = join(f.dir, 'worktrees/agent')
  git(root, ['worktree', 'add', '-q', '-b', 'agent', wt])
  git(root, ['worktree', 'lock', wt])
  // Set up, as merge requires: no LFS pointers, and an import cache.
  mkdirSync(join(wt, '.godot'))
  const gate = { FAKE_GATE_LOG: join(f.dir, 'verify.log'), GODOT_CLI_SELF: join(wt, 'godot-cli') }
  return { root, wt, into, f, env: (extra) => f.env({ ...gate, ...extra }) }
}

export function commit(dir: string, path: string, text: string, message = `Change ${path}`): void {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), text)
  git(dir, ['add', path])
  git(dir, ['commit', '-qm', message])
}

/**
 * Commits on the main checkout's branch, as another landing would.
 * @param r - The repositories.
 * @param path - The path.
 * @param text - The text.
 */
export function land(r: Repos, path: string, text: string): void {
  commit(r.root, path, text)
}

/**
 * Checks branch agent (or input's branch) for landing on the main checkout's branch, with `extra`
 * in its environment; a variable given as undefined is left out of it.
 * @param r - The repositories.
 * @param input - The input.
 * @param extra - The extra.
 * @returns The result.
 */
export const merge = (
  r: Repos,
  input: Readonly<Record<string, unknown>> = {},
  extra: Readonly<Record<string, string | undefined>> = {},
): Promise<Result> => {
  const set = Object.fromEntries(
    Object.entries(extra).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
  )
  return inProcess(
    r.root,
    'merge check',
    { branch: 'agent', ...input },
    { ...r.env(set), ...extra },
  )
}
/**
 * Each run of the worktree's godot-cli but its GUT step, as its arguments.
 * @param r - The repositories.
 * @returns Each run of the worktree's godot-cli but its GUT step, as its arguments.
 */
export const gateRuns = (r: Repos): string[] => {
  const log = join(r.f.dir, 'verify.log')
  const runs = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  return runs.filter((run) => !run.startsWith('merge-tests '))
}
