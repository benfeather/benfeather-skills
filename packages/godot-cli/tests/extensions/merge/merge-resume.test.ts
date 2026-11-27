import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
// A merge that stops part way (a conflict, a refused gate, a run cut short) and a rerun that
// finishes it.
import { afterEach, expect, it } from 'vitest'

import { defined } from '../../support/fixtures.ts'
import {
  cleanup,
  commit,
  gateRuns,
  ghCalls,
  land,
  merge,
  type MergeData,
  originTip,
  pr,
  repos,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const mergeHead = (r: ReturnType<typeof repos>) =>
  existsSync(join(r.root, '.git/worktrees/agent/MERGE_HEAD'))
const pushed = (r: ReturnType<typeof repos>) => git(r.origin, ['branch', '--list', 'agent']) !== ''

it('a conflict merging master in stops in the worktree; a rerun once added lands it', async () => {
  const r = repos()
  commit(r.wt, 'game/a.gd', 'extends Node2D\n')
  land(r, 'game/a.gd', 'extends Node3D\n')
  const first = await merge(r, pr)
  expect(first.error?.code).toBe('MERGE_CONFLICT')
  expect(first.error?.details).toMatchObject({
    state: 'conflicted',
    worktree: r.wt,
    conflicts: ['game/a.gd'],
  })
  expect(first.error?.message).toContain('run merge agent again')
  expect(mergeHead(r)).toBe(true)
  expect(pushed(r)).toBe(false)
  expect(ghCalls(r)).toEqual([])
  // Resolved on disk but not added: still unfinished, and named so.
  writeFileSync(join(r.wt, 'game/a.gd'), 'extends Node2D\n')
  const half = await merge(r, pr)
  expect(half.error?.code).toBe('MERGE_CONFLICT')
  expect(half.error?.details).toMatchObject({ state: 'conflicted', conflicts: ['game/a.gd'] })
  git(r.wt, ['add', 'game/a.gd'])
  const done = await merge(r, pr)
  expect(done.error).toBeNull()
  const data = done.data as MergeData
  expect(data.update).toMatchObject({ state: 'merge commit' })
  expect(data.state).toBe('merged')
  expect(mergeHead(r)).toBe(false)
  expect(git(r.root, ['show', 'HEAD:game/a.gd'])).toBe('extends Node2D')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
  expect(existsSync(r.wt)).toBe(false)
})

it("a rerun after a conflict needs nothing more: it opens the PR from the first run's fields and evidence", async () => {
  const r = repos()
  commit(r.wt, 'game/a.gd', 'extends Node2D\n')
  land(r, 'game/a.gd', 'extends Node3D\n')
  mkdirSync(join(r.root, '.tmp'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/shot.png'), 'png')
  const first = await merge(r, { ...pr, evidence: ['.tmp/shot.png'], as: '193', humanCheck: true })
  expect(first.error?.code).toBe('MERGE_CONFLICT')
  writeFileSync(join(r.wt, 'game/a.gd'), 'extends Node2D\n')
  git(r.wt, ['add', 'game/a.gd'])
  // A field given again replaces the first run's; the rest, the evidence and the sign-off stay.
  const done = await merge(r, { title: 'Land agent again' })
  expect(done.error).toBeNull()
  expect((done.data as MergeData).state).toBe('awaiting-human')
  const [opened] = r.gh.prs()
  expect(opened).toMatchObject({ title: 'Land agent again', labels: ['ready-for-human'] })
  expect(defined(opened).body).toStartWith('Closes #34\n')
  expect(defined(opened).body).toContain('run --dev and shoot')
  expect(defined(opened).body).toContain('`.tmp/shot.png` pinned at `.tmp/evidence/193/shot.png`')
})

it('a run whose evidence is refused keeps its PR fields: the rerun with the good evidence alone opens the PR', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/shot.png'), 'png')
  const first = await merge(r, { ...pr, evidence: ['.tmp/shot.png', '.tmp/gone.png'], as: '193' })
  expect(first.error?.message).toContain('.tmp/gone.png')
  expect(pushed(r)).toBe(false)
  const done = await merge(r, { evidence: ['.tmp/shot.png'], keep: true })
  expect(done.error).toBeNull()
  const [opened] = r.gh.prs()
  expect(opened).toMatchObject({ title: 'Land agent', state: 'MERGED' })
  expect(defined(opened).body).toContain('run --dev and shoot')
  expect(defined(opened).body).toContain('`.tmp/shot.png` pinned at `.tmp/evidence/193/shot.png`')
})

it('a first run without the PR fields names them before the gate, the smoke and the push', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { title: 'Land agent' })
  expect(result.error?.code).toBe('PR_FIELDS_REQUIRED')
  expect(result.error?.message).toContain(
    'summary, before, after, playtest, door, blastRadius, closes or refs',
  )
  expect(gateRuns(r)).toEqual([])
  expect(pushed(r)).toBe(false)
  expect(r.gh.prs()).toEqual([])
  // The rerun needs only the fields it lacked.
  const rest = Object.fromEntries(Object.entries(pr).filter(([field]) => field !== 'title'))
  expect((await merge(r, rest)).error).toBeNull()
  expect(r.gh.prs()[0]).toMatchObject({ title: 'Land agent', state: 'MERGED' })
})

it('a conflict resolved and committed by hand: the rerun finds master in the branch', async () => {
  const r = repos()
  commit(r.wt, 'game/a.gd', 'extends Node2D\n')
  land(r, 'game/a.gd', 'extends Node3D\n')
  expect((await merge(r, pr)).error?.code).toBe('MERGE_CONFLICT')
  writeFileSync(join(r.wt, 'game/a.gd'), 'extends Node2D\n')
  git(r.wt, ['add', 'game/a.gd'])
  git(r.wt, ['commit', '-q', '--no-edit'])
  const done = await merge(r, pr)
  expect(done.error).toBeNull()
  expect((done.data as MergeData).update).toMatchObject({ state: 'up to date' })
  expect((done.data as MergeData).state).toBe('merged')
})

it('a merge commit its gate refuses stays staged in the worktree, and nothing is pushed', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  const hook = join(r.root, '.git/hooks/pre-commit')
  writeFileSync(hook, '#!/bin/sh\necho gate failed >&2\nexit 1\n')
  chmodSync(hook, 0o755)
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('MERGE_COMMIT_FAILED')
  expect(result.error?.details).toMatchObject({ state: 'gate-failed', worktree: r.wt })
  expect(mergeHead(r)).toBe(true)
  expect(pushed(r)).toBe(false)
  expect(ghCalls(r)).toEqual([])
  expect(existsSync(r.wt)).toBe(true)
})

it('a branch holding master already passes the gate before its first push', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const refused = await merge(r, pr, { FAKE_GATE_EXIT: '1' })
  expect(refused.error?.code).toBe('GATE_FAILED')
  expect(refused.error?.details).toMatchObject({ state: 'gate-failed', worktree: r.wt })
  expect(pushed(r)).toBe(false)
  expect(ghCalls(r)).toEqual([])
  const held = await merge(r, { ...pr, humanCheck: true })
  expect((held.data as MergeData).update).toMatchObject({ state: 'up to date' })
  expect(pushed(r)).toBe(true)
  expect(gateRuns(r)).toEqual(['verify --json', 'verify --json'])
  // A rerun on the commit it pushed runs the gate again: the real gate returns that tree's pass.
  expect(((await merge(r)).data as MergeData).state).toBe('awaiting-human')
  expect(gateRuns(r)).toHaveLength(3)
})

it('a branch whose PR already merged (a run cut short) is pulled and cleaned up', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  // GitHub merged it, but the main checkout never pulled.
  const head = git(r.root, ['rev-parse', 'HEAD'])
  git(r.root, ['merge', '-q', '--no-ff', '--no-edit', 'agent'])
  git(r.root, ['push', '-q', 'origin', r.into])
  git(r.root, ['reset', '-q', '--hard', head])
  const result = await merge(r)
  expect(result.error).toBeNull()
  const data = result.data as MergeData
  expect(data.update).toMatchObject({ state: 'already landed' })
  expect(data.state).toBe('merged')
  expect(ghCalls(r)).toEqual([])
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
  expect(existsSync(r.wt)).toBe(false)
})

it('the pull lands when something else moves the checked-out branch during its fetch', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  // As the editor or another git did: once the fetch moves origin's ref, master and its files follow.
  const hook = join(
    r.root,
    git(r.root, ['rev-parse', '--git-path', 'hooks']),
    'reference-transaction',
  )
  mkdirSync(join(hook, '..'), { recursive: true })
  writeFileSync(
    hook,
    `#!/bin/sh\n[ "$1" = committed ] || exit 0\nwhile read -r old new ref; do\n  [ "$ref" = refs/remotes/origin/${r.into} ] || continue\n  git read-tree -u -m HEAD "$new" && git update-ref refs/heads/${r.into} "$new"\ndone\n`,
  )
  chmodSync(hook, 0o755)
  const result = await merge(r, pr)
  expect(result.error).toBeNull()
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
  expect(git(r.root, ['status', '--porcelain'])).toBe('')
})

it('--no-refresh leaves the editor alone and names the refresh calls still to make', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { ...pr, noRefresh: true, keep: true })
  expect(result.error).toBeNull()
  const data = result.data as MergeData
  expect(data.refresh).toBeNull()
  expect(data.next).toContain('editor_refresh on game/b.gd')
  expect(data.removed).toBeNull()
  expect(existsSync(r.wt)).toBe(true)
})

it('a branch whose profile has a smoke suite plays it after the gate, before the first push', async () => {
  const r = repos()
  const scenarios = { manifest: 'recipes.json', runner: 'drive.gd', suites: { smoke: ['a'] } }
  const a = { script: 'a.gd', args: [], alone: false, early: 0, late: null, lateWait: 1 }
  commit(r.wt, 'recipes.json', JSON.stringify({ a }))
  commit(r.wt, 'godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', scenarios }))
  const refused = await merge(r, pr, { FAKE_SMOKE_EXIT: '1' })
  expect(refused.error?.code).toBe('SMOKE_FAILED')
  // The checks' verdict: the gate passed, the scenarios failed, and no GUT test was reached.
  expect(refused.error?.details).toMatchObject({
    state: 'smoke-failed',
    worktree: r.wt,
    verdict: { outcome: 'failed', line: '1 of 2 checks passed; FAIL scenarios; ok gate' },
  })
  expect(pushed(r)).toBe(false)
  const landed = await merge(r, { ...pr, humanCheck: true })
  expect(landed.data).toMatchObject({
    verdict: { outcome: 'passed', line: '2 of 2 checks passed; ok gate, scenarios' },
  })
  expect(pushed(r)).toBe(true)
  const gateAndSmoke = ['verify --json', 'scenario run a --json']
  expect(gateRuns(r)).toEqual([...gateAndSmoke, ...gateAndSmoke])
})
