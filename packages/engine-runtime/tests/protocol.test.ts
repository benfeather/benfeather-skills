import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { admissionVariable, liveAdmission } from '../src/admission-record.ts'
import { gameOpen } from '../src/game-open.ts'
import { mutex, processIdentity, protocol, readJson, readOwner } from '../src/index.ts'
import { processRecord } from '../src/process-record.ts'
import { reap } from '../src/reap.ts'
import { pools } from './admission-support.ts'

/** Each way a shared record can name its protocol, and whether it is this runtime's. */
const others = [
  { kind: 'an older (missing)', fields: {}, named: 'none' },
  { kind: 'a newer', fields: { protocol: protocol + 1 }, named: String(protocol + 1) },
]

/**
 * This process as a live record names it.
 * @returns The record's fields.
 */
const live = () => ({ ...processRecord(process.pid), token: 'other' })

/**
 * Writes `record` to `name` under the pools folder.
 * @param name - The file, relative to the pools folder.
 * @param record - The record.
 * @returns Its path.
 */
function written(name: string, record: object): string {
  const path = join(pools(), name)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(record))
  return path
}

/**
 * The refusal a record of another protocol meets: both protocols and the upgrade, by name.
 * @param path - The record.
 * @param named - The record's protocol, as the message names it.
 * @returns The matcher.
 */
const refusal = (path: string, named: string): unknown =>
  expect.objectContaining({
    code: 'PROTOCOL_MISMATCH',
    message: expect.stringMatching(
      new RegExp(
        `${RegExp.escape(path)}.*protocol ${named}.*protocol ${String(protocol)}.*bun update`,
        'u',
      ),
    ) as unknown,
  })

/** Each shared record kind: where it lives, a live one, and how a tool reads it. */
const kinds = [
  {
    kind: 'slot holder',
    file: 'pool/holders/other.json',
    record: () => ({ ...live(), slots: 1, covers: 1 }),
    read: () => reap(join(pools(), 'pool', 'holders')).length > 0,
  },
  {
    kind: 'admission',
    file: 'admissions/other.json',
    record: () => ({
      ...live(),
      operation: 'test',
      job: null,
      checkout: '/x',
      since: '',
      lease: false,
    }),
    read: () => liveAdmission(pools(), { [admissionVariable]: 'other' }) !== undefined,
  },
  {
    kind: 'lock owner',
    file: 'lock/owner.json',
    record: () => ({ ...live(), command: 'test', startedAt: '' }),
    read: () => readOwner(join(pools(), 'lock')) !== undefined,
  },
  {
    kind: 'open game',
    file: 'playing',
    record: () => ({ pid: process.pid, identity: processIdentity(process.pid) }),
    read: () => gameOpen(pools()),
  },
]

describe.each(kinds)('a $kind record', ({ file, record, read }) => {
  it("of this runtime's protocol is read", () => {
    written(file, { ...record(), protocol })
    expect(read()).toBe(true)
  })

  it.each(others)(
    'of $kind protocol is refused, naming both and the upgrade, and kept',
    ({ fields, named }) => {
      // A dead holder's record, which a reap would remove were it this runtime's.
      const path = written(file, { ...record(), ...processRecord(2_147_483_647), ...fields })
      expect(read).toThrow(refusal(path, named))
      expect(existsSync(path)).toBe(true)
    },
  )
})

it("a lock this runtime takes names its protocol, and one of another's is never taken over", async () => {
  const lock = join(pools(), 'lock')
  const release = await mutex(lock, 'test')
  expect(readJson<object>(join(lock, 'owner.json'))).toMatchObject({ protocol })
  release()
  const path = written('lock/owner.json', { ...processRecord(2_147_483_647), token: 'gone' })
  await expect(mutex(lock, 'test')).rejects.toThrow(refusal(path, 'none'))
})
