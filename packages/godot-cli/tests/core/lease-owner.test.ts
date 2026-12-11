// What a checkout lease's refusal says of its holder: who it is, and the job to wait on.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { newOwner } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { ownerNotice } from '../../src/core/lease-owner.ts'

/**
 * A state folder's checkout lease, beside a jobs folder holding `jobs`, each a job.json's text.
 *
 * @param jobs - Each job's record, by its id.
 * @returns The lease's folder.
 */
function leaseBeside(jobs: Readonly<Record<string, string>>): string {
  const state = mkdtempSync(join(tmpdir(), 'lease-owner-'))
  for (const [id, record] of Object.entries(jobs)) {
    mkdirSync(join(state, 'jobs', id), { recursive: true })
    writeFileSync(join(state, 'jobs', id, 'job.json'), record)
  }
  return join(state, 'locks/workspace')
}

it('a holder no one can name is "another command", to wait on through job list', () => {
  const notice = ownerNotice(undefined, leaseBeside({}))
  expect(notice.holds).toMatch(/^another command holds the lease /u)
  expect(notice.advice).toMatch(/job list/u)
})

it('a holder running a job is named with it, a torn job record among them passed over', () => {
  const owner = newOwner('verify')
  const running = { operation: 'verify', state: 'running', pid: owner.pid }
  const directory = leaseBeside({ '1-job': JSON.stringify(running), '2-torn': '{' })
  const notice = ownerNotice(owner, directory)
  expect(notice.holds).toContain('job 1-job')
  expect(notice.advice).toBe('Wait for it with godot-cli job wait 1-job')
})
