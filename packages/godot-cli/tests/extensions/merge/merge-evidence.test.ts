// merge's evidence: what it copies into the main checkout's .tmp/evidence/<as>/, and what it leaves.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../../src/core/context.ts'
import { Job } from '../../../src/core/jobs.ts'
import { defined } from '../../support/fixtures.ts'
import { cleanup, commit, merge, pr, repos } from '../../support/merge-repos.ts'

/** A scenario run in the worktree that failed `failing` and passed `passing`, as its job records it. */
function failedScenarioJob(wt: string, failing: string, passing: string): string {
  const job = new Job(workspace(wt), 'scenario run', {})
  const run = (name: string, ok: boolean) => ({ step: name, ok, name, iteration: 1 })
  job.finish('failed', {
    version: 1,
    ok: false,
    operation: 'scenario run',
    jobId: job.record.id,
    data: null,
    error: {
      code: 'SCENARIOS_FAILED',
      message: `1 of 2 scenario runs failed: ${failing}.`,
      details: [run(failing, false), run(passing, true)],
      retryable: false,
    },
  })
  return job.record.id
}

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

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
})

it('two evidence files with one basename both survive, each under its own folder', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  for (const pose of ['holster', 'red']) {
    mkdirSync(join(r.wt, `.tmp/v7/${pose}`), { recursive: true })
    writeFileSync(join(r.wt, `.tmp/v7/${pose}/report.json`), pose)
  }
  const result = await merge(r, {
    ...pr,
    evidence: ['.tmp/v7/holster/report.json', '.tmp/v7/red/report.json'],
    as: '526',
  })
  expect(result.error).toBeNull()
  const copies = (result.data as { evidence: { copiedTo: string }[] }).evidence.map((e) =>
    readFileSync(e.copiedTo, 'utf8'),
  )
  expect(copies.toSorted()).toEqual(['holster', 'red'])
})

it("a rerun's evidence that would overwrite a kept copy is refused before anything merges", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  for (const pose of ['holster', 'red']) {
    mkdirSync(join(r.wt, `.tmp/${pose}`), { recursive: true })
    writeFileSync(join(r.wt, `.tmp/${pose}/report.json`), pose)
  }
  // The first run stops at its gate, keeping its evidence for the rerun.
  const first = await merge(
    r,
    { ...pr, evidence: ['.tmp/holster/report.json'], as: '526' },
    { FAKE_GATE_EXIT: '1' },
  )
  expect(first.error).not.toBeNull()
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const rerun = await merge(r, { evidence: ['.tmp/red/report.json'] })
  expect(rerun.error?.code).toBe('EVIDENCE_CLASH')
  expect(readFileSync(join(r.root, '.tmp/evidence/526/report.json'), 'utf8')).toBe('holster')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
})

it('a failed job is refused as evidence, naming its failures and the failed: opt-in', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const id = failedScenarioJob(r.wt, 'holster', 'red')
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r, { ...pr, evidence: [id], as: '248' })
  expect(result.error?.code).toBe('EVIDENCE_FAILED')
  expect(result.error?.message).toContain('holster')
  expect(result.error?.message).toContain(`failed:${id}`)
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
})

it('a job cited as failed:<id> is pinned, and the PR lists it as failed with what failed', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const id = failedScenarioJob(r.wt, 'holster', 'red')
  const result = await merge(r, { ...pr, evidence: [`failed:${id}`], as: '248' })
  expect(result.error).toBeNull()
  const manifest = JSON.parse(
    readFileSync(join(r.root, '.tmp/evidence/248', id, 'manifest.json'), 'utf8'),
  ) as { jobs: { id: string; state: string }[] }
  expect(manifest.jobs).toMatchObject([{ id, state: 'failed' }])
  const line = defined(
    defined(r.gh.prs()[0])
      .body.split('\n')
      .find((l) => l.includes(`\`${id}\``)),
  )
  expect(line).toContain('failed')
  expect(line).toContain('holster')
  // The passes stay out of it: the line names only what failed.
  expect(line).not.toContain('red')
})

it('failed: names a job, so a path given with it is refused', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.wt, '.tmp'), { recursive: true })
  writeFileSync(join(r.wt, '.tmp/shot.png'), 'png')
  const result = await merge(r, { ...pr, evidence: ['failed:.tmp/shot.png'], as: '248' })
  expect(result.error?.code).toBe('EVIDENCE_NOT_JOB')
})
