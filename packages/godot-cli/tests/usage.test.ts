import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { sessionUsage } from '../src/extensions/usage/usage.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function logs(): string {
  const directory = mkdtempSync(join(tmpdir(), 'usage-'))
  cleanup.push(() => {
    rmSync(directory, { recursive: true, force: true })
  })
  return directory
}

const turn = (id: string, usage: Readonly<Record<string, number>>) =>
  JSON.stringify({ type: 'assistant', message: { id, usage } })

test("usage sums each agent's turns, once per message, and counts the images users sent", () => {
  const directory = logs()
  writeFileSync(
    join(directory, 'main.jsonl'),
    [
      turn('a', { input_tokens: 10, cache_read_input_tokens: 90 }),
      turn('a', { input_tokens: 10, cache_read_input_tokens: 90 }),
      turn('b', { cache_creation_input_tokens: 300 }),
      JSON.stringify({ type: 'assistant', message: { id: 'c' } }),
      JSON.stringify({
        type: 'user',
        message: { content: [{ type: 'image' }, { type: 'image' }] },
      }),
      '{"type": "assistant", "message": {"id": "d", "usa',
      '',
    ].join('\n'),
  )
  mkdirSync(join(directory, 'main/subagents'), { recursive: true })
  writeFileSync(join(directory, 'main/subagents/child.jsonl'), turn('e', { input_tokens: 1000 }))
  writeFileSync(join(directory, 'main/subagents/notes.txt'), 'not a log')
  expect(sessionUsage(directory, 'main')).toEqual([
    { agent: 'child', turns: 1, input: 1000, averageContext: 1000, maxContext: 1000, images: 0 },
    { agent: 'main', turns: 2, input: 400, averageContext: 200, maxContext: 300, images: 2 },
  ])
})

test('usage reads the most recently changed session when none is named', () => {
  const directory = logs()
  writeFileSync(join(directory, 'old.jsonl'), turn('a', { input_tokens: 1 }))
  writeFileSync(join(directory, 'new.jsonl'), '')
  utimesSync(join(directory, 'old.jsonl'), new Date(1000), new Date(1000))
  expect(sessionUsage(directory)).toEqual([
    { agent: 'new', turns: 0, input: 0, averageContext: 0, maxContext: 0, images: 0 },
  ])
})

test("usage given an operation's name says what it takes, and where an operation's help is", () => {
  const directory = logs()
  writeFileSync(join(directory, 'main.jsonl'), '')
  let error: unknown
  try {
    sessionUsage(directory, 'scenario')
  } catch (thrown) {
    error = thrown
  }
  expect(error).toMatchObject({
    code: 'INVALID_ARGUMENT',
    message: expect.stringContaining('godot-dev <operation> --help') as unknown,
  })
  expect(String(error)).toContain('No Claude Code session scenario')
})

test('usage fails without logs, without a session, or on a session name that is not one', () => {
  const directory = logs()
  expect(() => sessionUsage(join(directory, 'missing'))).toThrow('No Claude session logs')
  expect(() => sessionUsage(directory)).toThrow('No matching session')
  expect(() => sessionUsage(directory, '../x')).toThrow('No Claude Code session ../x')
  expect(() => sessionUsage(directory, '')).toThrow('No Claude Code session')
})
