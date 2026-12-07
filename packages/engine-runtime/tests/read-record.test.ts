import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { processIdentity } from '../src/index.ts'
import { reap } from '../src/reap.ts'
import { stamped } from '../src/protocol.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/**
 * A holders folder holding one record of this live process, written with `token` as given.
 * @param token - The record's token.
 * @returns The holders folder.
 */
function holdersWith(token: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'pool-record-'))
  roots.push(root)
  const holders = join(root, 'holders')
  mkdirSync(holders)
  const record = {
    ...(token === undefined ? {} : { token }),
    pid: process.pid,
    identity: processIdentity(process.pid),
    slots: 1,
    covers: 1,
    operation: 'engine run',
    checkout: '/here',
    job: null,
    since: new Date().toISOString(),
  }
  writeFileSync(join(holders, 'from-its-name.json'), JSON.stringify(stamped(record)))
  return holders
}

it.each([
  ['missing', undefined],
  ['malformed', 42],
])(
  'a live holder whose record has its token %s still counts, under its file name (#213)',
  (_, token) => {
    expect(reap(holdersWith(token))).toEqual([
      expect.objectContaining({ token: 'from-its-name', slots: 1 }),
    ])
  },
)
