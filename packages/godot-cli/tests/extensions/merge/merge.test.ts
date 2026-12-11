// merge check, run in this process: the target's merge, the checks on the merged commit, the
// verdict and the commit it names, and the evidence it keeps in the main checkout.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { workspace } from '../../../src/core/context.ts'
import { Job } from '../../../src/core/jobs.ts'
import { cliPath, defined, inNamespace } from '../../support/fixtures.ts'
import { textOf } from '../../support/text-of.ts'
import {
  cleanup,
  commit,
  gateRuns,
  land,
  merge,
  mergeData,
  repos,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it('a branch holding its target is checked as it stands, and only checked', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const tip = git(r.wt, ['rev-parse', 'HEAD'])
  const main = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r)
  expect(result.error).toBeNull()
  const data = mergeData.parse(result.data)
  expect(data.update).toMatchObject({ state: 'up to date', from: tip, to: tip, target: main })
  expect(data.checked).toBe(tip)
  expect(gateRuns(r)).toEqual(['verify --json'])
  // It lands nothing: the target, the branch and its worktree stay as they were.
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(main)
  expect(git(r.root, ['rev-parse', 'agent'])).toBe(tip)
  expect(existsSync(r.wt)).toBe(true)
  expect(textOf('merge check', data)).toContain(`Checked: ${tip} (land exactly this commit).`)
})

it('a target that moved on is merged in through the commit hooks, and that merge is checked', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  const hook = join(r.root, '.git/hooks/pre-commit')
  writeFileSync(hook, `#!/bin/sh\necho gated >> "${join(r.f.dir, 'gate.log')}"\n`)
  chmodSync(hook, 0o755)
  const result = await merge(r)
  expect(result.error).toBeNull()
  const data = mergeData.parse(result.data)
  expect(data.update).toMatchObject({ state: 'merge commit' })
  expect(readFileSync(join(r.f.dir, 'gate.log'), 'utf8')).toBe('gated\n')
  const checked = defined(data.checked)
  expect(checked).toBe(git(r.wt, ['rev-parse', 'HEAD']))
  expect(git(r.root, ['rev-list', '--parents', '-n', '1', checked]).split(' ')).toHaveLength(3)
  expect(git(r.root, ['show', `${checked}:game/c.gd`])).toBe('extends Node')
  expect(textOf('merge check', data)).toContain(
    `Merged ${r.into} into agent through the commit hooks`,
  )
})

it('--into checks against a branch other than the main checkout’s', async () => {
  const r = repos()
  git(r.root, ['branch', 'spec'])
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  const result = await merge(r, { into: 'spec' })
  expect(result.error).toBeNull()
  const data = mergeData.parse(result.data)
  // spec lacks the main branch's new commit, and the branch already holds spec.
  expect(data.update).toMatchObject({
    state: 'up to date',
    target: git(r.root, ['rev-parse', 'spec']),
  })
  expect(git(r.root, ['ls-tree', '--name-only', defined(data.checked), 'game/'])).not.toContain(
    'c.gd',
  )
})

it('a branch with no worktree, or that is its own target, is refused before anything runs', async () => {
  const r = repos()
  git(r.root, ['branch', 'loose'])
  expect((await merge(r, { branch: 'loose' })).error?.code).toBe('MERGE_NEEDS_WORKTREE')
  expect((await merge(r, { into: 'agent' })).error?.code).toBe('INVALID_ARGUMENT')
  expect((await merge(r, { into: 'gone' })).error?.code).toBe('BRANCH_NOT_FOUND')
  expect(gateRuns(r)).toEqual([])
})

it('the passed checks’ jobs are copied into the main checkout’s evidence, beside the items given', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.wt, '.tmp'), { recursive: true })
  writeFileSync(join(r.wt, '.tmp/shot.png'), 'png')
  // The gate's job, as the worktree's godot-cli verify keeps it and names it in its result.
  const gate = new Job(workspace(r.wt), 'verify', {})
  gate.finish('passed', {})
  const id = gate.record.id
  const said = JSON.stringify({
    version: 1,
    ok: true,
    operation: 'verify',
    jobId: id,
    data: null,
    error: null,
  })
  const result = await merge(
    r,
    { evidence: ['.tmp/shot.png'], as: '346' },
    { FAKE_GATE_DOES: `echo '${said}'` },
  )
  expect(result.error).toBeNull()
  const data = mergeData.parse(result.data)
  expect(data.jobs).toEqual([id])
  const folder = join(r.root, '.tmp/evidence/346')
  expect(readFileSync(join(folder, 'shot.png'), 'utf8')).toBe('png')
  expect(existsSync(join(folder, id, 'manifest.json'))).toBe(true)
  expect(data.evidence.map((e) => e.item)).toEqual(['.tmp/shot.png', id])
})

it('the earlier jobs reused passes name are kept as evidence too, each once', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const job = (operation: string) => {
    const kept = new Job(workspace(r.wt), operation, {})
    kept.finish('passed', {})
    return kept.record.id
  }
  const [gate, earlier] = [job('verify'), job('verify')]
  const said = (operation: string, jobId: string | null, data: object) =>
    `echo '${JSON.stringify({ version: 1, ok: true, operation, jobId, data, error: null })}'`
  const result = await merge(
    r,
    { as: '346' },
    {
      // The gate reused an earlier pass, and the GUT step reused that same job's.
      FAKE_GATE_DOES: said('verify', gate, { reused: { job: earlier } }),
      FAKE_TEST_DOES: said('merge-tests', null, { tests: ['t.gd'], reason: 'r', reused: earlier }),
    },
  )
  expect(result.error).toBeNull()
  expect(mergeData.parse(result.data).jobs).toEqual([gate, earlier])
  expect(existsSync(join(r.root, '.tmp/evidence/346', earlier, 'manifest.json'))).toBe(true)
})

it('every unusable evidence item is named at once, before any check runs', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const failed = new Job(workspace(r.wt), 'scenario run', {})
  failed.finish('failed', { ok: false })
  const result = await merge(r, { evidence: [failed.record.id, '.tmp/missing'] })
  expect(result.error?.code).toBe('EVIDENCE_REJECTED')
  expect(result.error?.message).toContain(failed.record.id)
  expect(result.error?.message).toContain('.tmp/missing')
  expect(gateRuns(r)).toEqual([])
})

it("evidence in the main checkout's .tmp is found by relative or absolute path", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp/research'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/research/sheet.png'), 'png')
  writeFileSync(join(r.root, '.tmp/notes.md'), 'notes')
  const result = await merge(r, {
    evidence: ['.tmp/research', join(r.root, '.tmp/notes.md')],
    as: 'research',
  })
  expect(result.error).toBeNull()
  const evidence = join(r.root, '.tmp/evidence/research')
  expect(readFileSync(join(evidence, 'research/sheet.png'), 'utf8')).toBe('png')
  expect(readFileSync(join(evidence, 'notes.md'), 'utf8')).toBe('notes')
  // A worktree's pinned evidence, named from the main checkout, as evidence pin there prints it.
  mkdirSync(join(r.wt, '.tmp/godot-cli/evidence/pin'), { recursive: true })
  writeFileSync(join(r.wt, '.tmp/godot-cli/evidence/pin/manifest.json'), '{}')
  const pinned = await merge(r, {
    evidence: [relative(r.root, join(r.wt, '.tmp/godot-cli/evidence/pin'))],
    as: 'pinned',
  })
  expect(pinned.error).toBeNull()
  expect(existsSync(join(r.root, '.tmp/evidence/pinned/pin/manifest.json'))).toBe(true)
  // Outside both checkouts' scratch is still refused.
  expect((await merge(r, { evidence: [r.f.dir] })).error?.code).toBe('PATH_OUTSIDE_WORKSPACE')
})

inNamespace('the CLI runs merge check from a worktree, naming the checked commit', () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const run = Bun.spawnSync([process.execPath, cliPath, 'merge', 'check', 'agent', '--json'], {
    cwd: r.wt,
    env: r.env(),
  })
  const result = z
    .looseObject({ ok: z.boolean(), data: mergeData })
    .parse(JSON.parse(z.string().parse(run.stdout.toString().trim().split('\n').pop())))
  expect(result.ok).toBe(true)
  expect(result.data.checked).toBe(git(r.wt, ['rev-parse', 'HEAD']))
})
