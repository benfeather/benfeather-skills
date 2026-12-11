// The staged gate's plumbing: its git calls, and its paths turned back to the checkout's.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { rehomeStagedLogs } from '../../src/verify/rehome-staged-logs.ts'
import { rehomeStagedOutcome } from '../../src/verify/rehome-staged-outcome.ts'
import { stagedGit } from '../../src/verify/staged-git.ts'

it('a git call that fails silently says git said nothing', () => {
  const folder = mkdtempSync(join(tmpdir(), 'staged-git-'))
  expect(() => stagedGit(folder, ['config', '--get', 'fixture.unset'], 'Retry.')).toThrow(
    /git config --get fixture\.unset says nothing\. Retry\./u,
  )
})

it('what a staged run throws that is no Error passes out as it is', async () => {
  await expect(
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the case under test: a rejection that is no Error
    rehomeStagedOutcome('/tree', '/root', () => Promise.reject(new Map([['at', '/tree']]))),
  ).rejects.toEqual(new Map([['at', '/tree']]))
})

it("only a job's own log files are rehomed: not its other artifacts, nor a log that is no file", () => {
  const directory = mkdtempSync(join(tmpdir(), 'staged-job-'))
  const logs = join(directory, 'logs')
  mkdirSync(join(logs, 'folder.log'), { recursive: true })
  const write = (path: string) => {
    writeFileSync(path, 'ran in /tree/game\n')
    return path
  }
  const log = write(join(logs, 'run.log'))
  const shot = write(join(logs, 'shot.png'))
  const elsewhere = write(join(directory, 'other.log'))
  const artifacts = [log, shot, elsewhere, join(logs, 'folder.log'), join(logs, 'gone.log')]
  rehomeStagedLogs({ directory, record: { artifacts } }, '/tree', '/root')
  expect(readFileSync(log, 'utf8')).toBe('ran in /root/game\n')
  expect(readFileSync(shot, 'utf8')).toBe('ran in /tree/game\n')
  expect(readFileSync(elsewhere, 'utf8')).toBe('ran in /tree/game\n')
})
