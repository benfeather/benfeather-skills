import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { readAccount } from '../src/run-account.ts'

/**
 * A Claude Code transcript of shell commands, each with what came back.
 *
 * @param results - Each command's result: its text, and whether it was an error; undefined when unanswered.
 * @returns The transcript.
 */
function claudeRan(
  results: readonly (readonly [text: unknown, isError: boolean] | undefined)[],
): string {
  return results
    .flatMap((result, index) => {
      const id = `call-${index}`
      const use = { type: 'tool_use', id, name: 'Bash', input: { command: `step ${index}` } }
      const call = { type: 'assistant', message: { content: [use] } }
      if (result === undefined) return [call]
      const [content, isError] = result
      const answer = { type: 'tool_result', tool_use_id: id, content, is_error: isError }
      return [call, { type: 'user', message: { content: [answer] } }]
    })
    .map((event) => JSON.stringify(event))
    .join('\n')
}

describe('readAccount', () => {
  it('reads each Claude command’s outcome from its result', () => {
    const { commands } = readAccount(
      claudeRan([
        ['fine', false],
        [[{ type: 'text', text: 'Exit code 2\nboom' }], true],
        ['Permission to use Bash has been denied.', true],
        ['Command running in background with ID: b1', false],
        ['half\nCommand did not complete within its 120s timeout', false],
        undefined,
      ]),
    )
    expect(commands).toEqual([
      { command: 'step 0', outcome: 'exit 0' },
      { command: 'step 1', outcome: 'exit 2' },
      { command: 'step 2', outcome: 'refused' },
      { command: 'step 3', outcome: 'left running' },
      { command: 'step 4', outcome: 'left running' },
      { command: 'step 5', outcome: 'no result' },
    ])
  })

  it('takes the last reply of a Claude run that replied more than once', () => {
    const replies = ['Waiting on the build.', 'Built and tested.']
    const text = replies.map((result) => JSON.stringify({ type: 'result', result })).join('\n')
    expect(readAccount(text).reply).toBe('Built and tested.')
  })

  it('reads a Codex run’s commands and its last message', async () => {
    const account = readAccount(
      await readFile(join(import.meta.dirname, 'transcripts', 'codex.jsonl'), 'utf8'),
    )
    expect(account.reply).toBe('Done.')
    expect(account.commands[0]).toEqual({
      command: expect.stringContaining('SKILL.md'),
      outcome: 'exit 0',
    })
  })

  it('gives a Codex command cut off before it ended no exit code', () => {
    const item = { type: 'command_execution', command: 'sleep 99', exit_code: null }
    expect(readAccount(JSON.stringify({ type: 'item.completed', item })).commands).toEqual([
      { command: 'sleep 99', outcome: 'no result' },
    ])
  })

  it('has no reply for a run that ended without one', () => {
    expect(readAccount('')).toEqual({ reply: null, commands: [] })
  })
})
