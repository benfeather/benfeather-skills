import { randomBytes } from 'node:crypto'

import { expect, it } from 'vitest'

import { keyTime } from '../../src/verify/key-time.ts'

const randomKey = (): string => randomBytes(32).toString('hex')

it('content times lie before any time a checkout writes today', () => {
  for (const key of ['0'.repeat(64), 'f'.repeat(64), randomKey()])
    expect(new Date(keyTime(key) * 1000).getUTCFullYear()).toBeLessThan(2001)
})
