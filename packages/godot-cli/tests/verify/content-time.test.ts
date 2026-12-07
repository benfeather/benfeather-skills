// Godot trusts a file whose time its cache records, so the safety property of a staged tree's
// content times (#341): a file whose bytes differ from those the record was made against never
// gets that time.
import { randomBytes } from 'node:crypto'

import { expect, it } from 'vitest'

import { type ContentTime, contentTime } from '../../src/verify/content-time.ts'
import { keyTime } from '../../src/verify/key-time.ts'

const randomKey = (): string => randomBytes(32).toString('hex')

it('a changed key never gets the time the cache records, whatever the last run gave', () => {
  for (let trial = 0; trial < 2000; trial++) {
    const key = randomKey()
    const last: ContentTime = { key: randomKey(), time: keyTime(key) }
    // The worst case: the record holds exactly the time the new key maps to.
    for (const recorded of [keyTime(key), last.time, undefined])
      expect(contentTime(key, last, recorded)).not.toBe(recorded)
    expect(contentTime(key, undefined, keyTime(key))).not.toBe(keyTime(key))
  }
})

it('an unchanged key keeps its time only while the cache records that time', () => {
  const key = randomKey()
  const last = { key, time: keyTime(key) + 7 }
  expect(contentTime(key, last, last.time)).toBe(last.time)
  // Godot rewrote the file during the last run, so its record is of other bytes.
  expect(contentTime(key, last, last.time + 1)).not.toBe(last.time + 1)
  expect(contentTime(key, last)).not.toBe(last.time)
})
