import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { logTail } from '../src/log-tail.ts'
import { checkout } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/**
 * A file in a scratch folder holding `text`.
 * @param text - The text.
 * @returns The file's path.
 */
function file(text: string): string {
  const f = checkout('log-tail')
  cleanup.push(f.close)
  const path = join(f.ws.root, 'run.log')
  writeFileSync(path, text)
  return path
}

it("keeps a file's last characters, multi-byte ones whole", () => {
  const text = `${'x'.repeat(5000)}ünïcödé end\n`
  expect(logTail(file(text), 12)).toEqual({ text: text.slice(-12), truncated: true })
})

it('keeps the whole of a file shorter than the tail', () => {
  expect(logTail(file('short\n'), 100)).toEqual({ text: 'short\n', truncated: false })
})
