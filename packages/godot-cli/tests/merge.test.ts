import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { git, Job } from 'dev-runtime'
// A merge's landing, run in this process: evidence, the PR, the pull, the refresh and the clean-up.
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../src/core/context.ts'
import { lease } from '../src/core/locks.ts'
import { cli, humanEditor, recordedCalls } from './fakes.ts'
import { cliPath, isolation, defined } from './fixtures.ts'
import { inProcess } from './in-process.ts'
import {
  branchExists,
  cleanup,
  commit,
  land,
  mergeTemplate,
  merge,
  originTip,
  pr,
  repos,
  type MergeData,
} from './merge-repos.ts'

/** A body in the PR template's shape, holding merge's fields and the evidence it pinned. */
function expectTemplate(body: string, jobId: string): void {
  const template = readFileSync(mergeTemplate, 'utf8')
  const marks = (text: string) => text.split('\n').filter((l) => /^(?:Closes #|## |\*\*)/u.test(l))
  expect(marks(body).map((l) => l.replace(/#\d+$/u, '#').replace(/\*\* .*$/u, '**'))).toEqual(
    marks(template).map((l) => l.replace(/\*\* .*$/u, '**')),
  )
  expect(body).toStartWith('Closes #34\n\n## Summary\n\nagent\n  lands\n\n## Evidence\n')
  expect(body).toContain('- **Before:** the test fails\n- **After:** the test passes')
  expect(body).toContain('## Playtest\n\nrun --dev and shoot\n')
  expect(body).toContain(`\`${jobId}\` pinned at \`.tmp/evidence/map-07/`)
  expect(body).not.toContain('<!--')
  expect(body).toEndWith('## Merge Danger\n\n**Door:** two-way\n\n**Blast Radius:** tools\n')
}

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it.skipIf(!isolation)(
  'a finished branch lands as a PR: opened with the template, merged by a merge commit, pulled',
  async () => {
    const r = repos()
    commit(r.wt, 'game/b.gd', 'extends Node\n')
    mkdirSync(join(r.wt, '.tmp'), { recursive: true })
    writeFileSync(join(r.wt, '.tmp/shot.png'), 'png')
    // A finished job in the worktree, whose sealed artifact merge pins.
    const job = new Job(workspace(r.wt), 'render run', {})
    job.artifact(join(r.wt, '.tmp/shot.png'))
    job.finish('passed', {})
    const tip = git(r.wt, ['rev-parse', 'HEAD'])
    const result = await merge(r, {
      ...pr,
      evidence: ['.tmp/shot.png', job.record.id],
      as: 'map-07',
    })
    expect(result.error).toBeNull()
    const data = result.data as MergeData
    expect(data.state).toBe('merged')
    const evidence = join(r.root, '.tmp/evidence/map-07')
    expect(readFileSync(join(evidence, 'shot.png'), 'utf8')).toBe('png')
    expect(existsSync(join(evidence, job.record.id, 'manifest.json'))).toBe(true)
    // The branch is pushed and opened as a PR into the main checkout's branch, from the template.
    const [opened] = r.gh.prs()
    expect(opened).toMatchObject({ head: 'agent', base: r.into, title: 'Land agent', labels: [] })
    expectTemplate(defined(opened).body, job.record.id)
    expect(data.pr).toMatchObject({ number: 1, url: defined(opened).url, created: true })
    // Merged by a merge commit, matching the pushed head.
    expect(r.gh.calls().map((c) => c.slice(0, 2).join(' '))).toEqual([
      'pr list',
      'issue view',
      'pr create',
      'pr merge',
      'repo view',
    ])
    expect(r.gh.calls().at(-2)).toEqual(['pr', 'merge', '1', '--merge', '--match-head-commit', tip])
    // Into the default branch, GitHub closes the issues from the body: merge leaves them be.
    expect(data.closed).toEqual([])
    expect(r.gh.closed()).toEqual([])
    // The main checkout pulled GitHub's merge commit, imported it, and cleaned up.
    expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
    expect(git(r.root, ['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ')).toHaveLength(3)
    expect(existsSync(join(r.root, 'game/b.gd'))).toBe(true)
    expect(data.refresh?.import).toBeDefined()
    expect(readFileSync(r.f.godotLog, 'utf8')).toContain('import')
    expect(data.removed).toEqual({ worktree: r.wt, branch: 'agent' })
    expect(existsSync(r.wt)).toBe(false)
    expect(branchExists(r)).toBe(false)
    expect(git(r.origin, ['branch', '--list', 'agent'])).toBe('')
  },
  30_000,
)

it.skipIf(!isolation)(
  'a merge that changes the profile refreshes with the merged toolkit, in a fresh process',
  async () => {
    const r = repos()
    const profile = JSON.parse(readFileSync(join(r.wt, 'godot-dev.json'), 'utf8')) as object
    commit(r.wt, 'godot-dev.json', JSON.stringify({ ...profile, newerKey: true }))
    const result = await merge(r, { ...pr, keep: true })
    expect(result.error).toBeNull()
    const data = result.data as MergeData
    expect(data.refresh?.import).toBeDefined()
    expect(readFileSync(r.f.godotLog, 'utf8')).toContain('import')
  },
  60_000,
)

/** Whether a log file exists and mentions the text. */
function logMentions(path: string, text: string): boolean {
  return existsSync(path) && readFileSync(path, 'utf8').includes(text)
}

it('master moved on: merge brings it into the branch through the gate before the push', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  // The branch's merge commit goes through the gate in the worktree, as the pre-commit hook.
  const hook = join(r.root, '.git/hooks/pre-commit')
  writeFileSync(hook, `#!/bin/sh\necho gated >> "${join(r.f.dir, 'gate.log')}"\n`)
  chmodSync(hook, 0o755)
  const result = await merge(r, pr)
  expect(result.error).toBeNull()
  const data = result.data as MergeData
  expect(data.update).toMatchObject({ state: 'merge commit' })
  expect(readFileSync(join(r.f.dir, 'gate.log'), 'utf8')).toBe('gated\n')
  // The PR's head is that merge: the branch and master, so GitHub merges the tree that passed.
  const merged = r.gh.calls().find((call) => call.slice(0, 2).join(' ') === 'pr merge')
  const head = defined(defined(merged).at(-1))
  expect(git(r.root, ['rev-list', '--parents', '-n', '1', head]).split(' ')).toHaveLength(3)
  expect(git(r.root, ['show', `${head}:game/c.gd`])).toBe('extends Node')
  expect(data.removed).toMatchObject({ branch: 'agent' })
  // Its own pull changed the main checkout's sources: that is no change behind the job's back.
  const job = cli(r.root, ['job', 'inspect', defined(result.jobId)], r.env()).data
  expect(job).toMatchObject({ state: 'passed', sourceChanged: false })
  expect(job).not.toHaveProperty('sourceWarning')
}, 30_000)

it("the worktree's jobs outlive it: merge copies them to the main checkout by id", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  // A failed job an issue might cite, with a log in its own folder.
  const job = new Job(workspace(r.wt), 'scenario run', {})
  const log = job.log('host')
  mkdirSync(join(log, '..'), { recursive: true })
  writeFileSync(log, 'Scenario: FAIL the thing\n')
  job.finish('failed', { ok: false })
  const id = job.record.id
  const result = await merge(r, pr)
  expect(result.error).toBeNull()
  expect((result.data as MergeData & { adoptedJobs: string[] }).adoptedJobs).toContain(id)
  expect(existsSync(r.wt)).toBe(false)
  const inspected = cli(r.root, ['job', 'inspect', id, '--logs'], r.env())
  expect(inspected.error).toBeNull()
  const data = inspected.data as {
    job: { state: string; adoptedFrom: string }
    logs: { path: string; tail: string }[]
  }
  expect(data.job).toMatchObject({ state: 'failed', adoptedFrom: r.wt })
  expect(JSON.stringify(data.logs)).toContain('Scenario: FAIL the thing')
  expect(cli(r.root, ['job', 'wait', id, '--timeout', '1'], r.env()).error).toBeNull()
  // Another worktree, made later, finds it in the main checkout too.
  const later = join(r.f.dir, 'worktrees/later')
  git(r.root, ['worktree', 'add', '-q', '-b', 'later', later])
  expect(cli(later, ['job', 'inspect', id], r.env()).error).toBeNull()
}, 30_000)

it('every unusable evidence item is named at once, and nothing is merged', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const failed = new Job(workspace(r.wt), 'scenario run', {})
  failed.finish('failed', { ok: false })
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r, { ...pr, evidence: [failed.record.id, '.tmp/missing'] })
  expect(result.error?.code).toBe('EVIDENCE_REJECTED')
  expect(result.error?.message).toContain(failed.record.id)
  expect(result.error?.message).toContain('.tmp/missing')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
  // Nothing pushed, and no PR.
  expect(git(r.origin, ['branch', '--list', 'agent'])).toBe('')
  expect(r.gh.calls()).toEqual([])
}, 30_000)

it("evidence in the main checkout's .tmp is found by relative or absolute path", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp/research'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/research/sheet.png'), 'png')
  writeFileSync(join(r.root, '.tmp/notes.md'), 'notes')
  const result = await merge(r, {
    evidence: ['.tmp/research', join(r.root, '.tmp/notes.md')],
    as: 'research',
    ...pr,
    keep: true,
  })
  expect(result.error).toBeNull()
  const evidence = join(r.root, '.tmp/evidence/research')
  expect(readFileSync(join(evidence, 'research/sheet.png'), 'utf8')).toBe('png')
  expect(readFileSync(join(evidence, 'notes.md'), 'utf8')).toBe('notes')
  // A worktree's pinned evidence, named from the main checkout, as evidence pin there prints it.
  mkdirSync(join(r.wt, '.tmp/godot-dev/evidence/pin'), { recursive: true })
  writeFileSync(join(r.wt, '.tmp/godot-dev/evidence/pin/manifest.json'), '{}')
  const pinned = await merge(r, {
    evidence: [relative(r.root, join(r.wt, '.tmp/godot-dev/evidence/pin'))],
    as: 'pinned',
    ...pr,
    keep: true,
  })
  expect(pinned.error).toBeNull()
  expect(existsSync(join(r.root, '.tmp/evidence/pinned/pin/manifest.json'))).toBe(true)
  // Outside both checkouts' scratch is still refused.
  expect((await merge(r, { evidence: [join(r.f.dir, 'origin.git')] })).error?.code).toBe(
    'PATH_OUTSIDE_WORKSPACE',
  )
}, 30_000)

it('evidence already at its destination (an earlier run pinned it) stays and is listed', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp/evidence/112'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/evidence/112/sheet2.png'), 'png')
  const result = await merge(r, { ...pr, evidence: ['.tmp/evidence/112/sheet2.png'], as: '112' })
  expect(result.error).toBeNull()
  expect(readFileSync(join(r.root, '.tmp/evidence/112/sheet2.png'), 'utf8')).toBe('png')
  expect(defined(r.gh.prs()[0]).body).toContain(
    '`.tmp/evidence/112/sheet2.png` pinned at `.tmp/evidence/112/sheet2.png`',
  )
}, 30_000)

it('evidence that is the --as folder, or a folder in it, stays where it is', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp/evidence/753/shots'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/evidence/753/shots/a.png'), 'png')
  const result = await merge(r, {
    ...pr,
    evidence: ['.tmp/evidence/753', '.tmp/evidence/753/shots'],
    as: '753',
  })
  expect(result.error).toBeNull()
  expect(readFileSync(join(r.root, '.tmp/evidence/753/shots/a.png'), 'utf8')).toBe('png')
  // Nothing is copied into itself.
  expect(existsSync(join(r.root, '.tmp/evidence/753/753'))).toBe(false)
  expect(existsSync(join(r.root, '.tmp/evidence/753/shots/shots'))).toBe(false)
}, 30_000)

it('uncommitted changes in the worktree stop the merge before it starts', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node2D\n')
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
  expect(r.gh.calls()).toEqual([])
}, 30_000)

it('an untracked file keeps the worktree and branch after the merge, and says which', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'notes.txt'), 'never added')
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('WORKTREE_KEPT')
  expect(result.error?.details).toMatchObject({ uncommitted: ['?? notes.txt'] })
  expect(existsSync(join(r.root, 'game/b.gd'))).toBe(true)
  expect(existsSync(r.wt)).toBe(true)
  expect(branchExists(r)).toBe(true)
}, 30_000)

it("a running gate delays the pull rather than failing it; the CLI takes the PR's fields", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const release = await lease(join(workspace(r.root).state, 'locks/workspace'), 'verify')
  const started = Date.now()
  const head = git(r.root, ['rev-parse', 'HEAD'])
  // The CLI, in a process of its own, so the lease it waits on is another's.
  const fields = ['--closes', '34', '--title', 'Land agent', '--summary', 'agent']
  const danger = [
    '--before',
    'red',
    '--after',
    'green',
    '--playtest',
    'none',
    '--door',
    'two-way',
    '--blast-radius',
    'x',
  ]
  const proc = Bun.spawn(['bun', cliPath, '--json', 'merge', 'agent', ...fields, ...danger], {
    cwd: r.root,
    env: r.env(),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  await Bun.sleep(1500)
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
  release()
  await proc.exited
  const out = defined((await new Response(proc.stdout).text()).trim().split('\n').at(-1))
  expect((JSON.parse(out) as { ok: boolean }).ok).toBe(true)
  expect(Date.now() - started).toBeGreaterThanOrEqual(1500)
  expect(git(r.root, ['log', '-1', '--format=%s'])).toBe('Merge pull request #1 from agent')
  expect(defined(r.gh.prs()[0]).body).toContain('**Blast Radius:** x')
}, 30_000)

it('with an editor open, merge refreshes it on the changed files instead of importing', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'class_name Beta\nextends Node\n')
  await humanEditor(r.f, r.root)
  const result = await merge(r, { ...pr, classWait: 5 }, { FAKE_CLASSES: 'Beta=game/b.gd' })
  expect(result.error).toBeNull()
  expect((result.data as MergeData).refresh?.editor).toMatchObject({ classes: 1 })
  const calls = recordedCalls(r.f).filter((c) => c.name !== 'discover_tools')
  expect(calls.map((c) => c.name)).toEqual([
    'extensions_refresh',
    'editor_refresh',
    'editor_wait_for_idle',
  ])
  expect(defined(calls[1]).args).toEqual({ file_paths: ['res://game/b.gd'] })
  expect(logMentions(r.f.godotLog, 'import')).toBe(false)
}, 30_000)

it('--into lands on a branch a worktree holds, from any checkout, and its rerun keeps it', async () => {
  const r = repos()
  git(r.root, ['branch', 'spec'])
  git(r.root, ['push', '-q', '-u', 'origin', 'spec'])
  const integration = join(r.f.dir, 'worktrees/spec')
  git(r.root, ['worktree', 'add', '-q', integration, 'spec'])
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  // Without --into a worktree is refused, so a worker's merge never lands on its own branch.
  const unasked = await inProcess(integration, 'merge', { branch: 'agent', ...pr }, r.env())
  expect(unasked.error?.code).toBe('MERGE_MAIN_CHECKOUT_ONLY')
  const nowhere = await merge(r, { ...pr, into: 'no-such-branch' })
  expect(nowhere.error?.code).toBe('MERGE_TARGET_NOT_CHECKED_OUT')
  // A run the gate stops keeps --into with the PR fields, so the rerun lands on spec too.
  const stopped = await merge(r, { ...pr, into: 'spec' }, { FAKE_GATE_EXIT: '1' })
  expect(stopped.error?.code).toBe('GATE_FAILED')
  const result = await merge(r)
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ state: 'merged', into: 'spec' })
  // The PR's base, the remote's branch and the pull are the integration branch's, not master's.
  expect(r.gh.prs()[0]).toMatchObject({ base: 'spec' })
  expect(git(r.origin, ['show', 'spec:game/b.gd'])).toBe('extends Node')
  expect(existsSync(join(integration, 'game/b.gd'))).toBe(true)
  expect(existsSync(join(r.root, 'game/b.gd'))).toBe(false)
  expect(originTip(r)).toBe(git(r.root, ['rev-parse', 'HEAD']))
}, 30_000)
