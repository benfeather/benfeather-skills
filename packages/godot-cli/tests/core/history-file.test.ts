import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mutex } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { appendHistory, historyLock } from '../../src/core/history-file.ts'

it('an append made while another checkout trims the history is kept', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'history-')), 'times.jsonl')
  writeFileSync(file, 'old\n')
  // The other checkout's trim: it reads the history, then renames its rewrite over the file.
  const release = await mutex(historyLock(file), 'trim')
  const read = readFileSync(file, 'utf8')
  const appended = appendHistory(file, ['sibling'], { trimBytes: 1e6, keptLines: 10 })
  writeFileSync(`${file}.trim`, read)
  renameSync(`${file}.trim`, file)
  release()
  await appended
  expect(readFileSync(file, 'utf8').trimEnd().split('\n')).toEqual(['old', 'sibling'])
})

it('appending no lines leaves the history as it was, not even made', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'history-')), 'times.jsonl')
  await appendHistory(file, [], { trimBytes: 1e6, keptLines: 10 })
  expect(existsSync(file)).toBe(false)
})
