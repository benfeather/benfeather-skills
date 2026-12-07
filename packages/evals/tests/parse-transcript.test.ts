import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { activationLog, invokedSkills } from '../src/activation-log.ts'
import { claude } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'

const HOME = '/sandbox/home'

/**
 * Reads a recorded transcript.
 *
 * @param name - The file in `tests/transcripts/`.
 * @returns Its text.
 */
async function transcript(name: string): Promise<string> {
  return readFile(join(import.meta.dirname, 'transcripts', name), 'utf8')
}

describe('claude.parseTranscript', () => {
  it('reads turns, tokens, cost and the skills and MCP servers the session started with', async () => {
    const parsed = claude.parseTranscript(
      await transcript('claude.jsonl'),
      join(HOME, claude.home.skillsDir),
    )
    expect(parsed).toMatchObject({
      completed: true,
      turns: 4,
      costUsd: 0.0123,
      tokens: { input: 12, output: 345, cacheRead: 6789, cacheWrite: 1011 },
      visibleSkills: ['shell-style'],
      mcpServers: ['context7'],
    })
  })

  it('logs a Skill call as opening the skill’s SKILL.md, and a Read of a reference', async () => {
    const parsed = claude.parseTranscript(
      await transcript('claude.jsonl'),
      join(HOME, claude.home.skillsDir),
    )
    expect(
      activationLog(parsed.toolCalls, { home: HOME, skillsDir: claude.home.skillsDir }),
    ).toEqual([
      { skill: 'shell-style', file: 'SKILL.md', tool: 'Skill' },
      { skill: 'shell-style', file: 'references/quoting.md', tool: 'Read' },
    ])
  })

  it('marks a transcript cut off before its result as incomplete', async () => {
    const text = (await transcript('claude.jsonl')).split('\n').slice(0, 4).join('\n')
    const parsed = claude.parseTranscript(text, join(HOME, claude.home.skillsDir))
    expect(parsed.completed).toBe(false)
    expect(parsed.toolCalls.length).toBeGreaterThan(0)
  })

  it('reports no visible skills when the session never started', () => {
    const notLoggedIn =
      '{"type":"result","subtype":"success","is_error":true,"num_turns":1,"total_cost_usd":0,' +
      '"usage":{"input_tokens":0,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},' +
      '"result":"Not logged in"}'
    expect(claude.parseTranscript(notLoggedIn, '')).toMatchObject({
      visibleSkills: null,
      mcpServers: null,
    })
  })
})

describe('codex.parseTranscript', () => {
  it('reads tokens with cached input split out, and reports no cost', async () => {
    const parsed = codex.parseTranscript(
      await transcript('codex.jsonl'),
      join(HOME, codex.home.skillsDir),
    )
    expect(parsed).toMatchObject({
      completed: true,
      costUsd: null,
      visibleSkills: null,
      tokens: { input: 7068, output: 40, cacheRead: 20_000, cacheWrite: 100 },
    })
    expect(parsed.turns).toBeGreaterThan(0)
  })

  it('logs a skill the prompt invoked, which a recorded run loaded with no tool call', async () => {
    const parsed = codex.parseTranscript(
      await transcript('codex-prompt-invocation.jsonl'),
      join(HOME, codex.home.skillsDir),
    )
    const skill = 'prompt-probe-3f9a'
    const invoked = invokedSkills(`$${skill} Say hello.`, codex.skillMention, [skill])
    expect(parsed.toolCalls).toEqual([])
    expect(
      activationLog(parsed.toolCalls, { home: HOME, skillsDir: codex.home.skillsDir }, invoked),
    ).toEqual([{ skill, file: 'SKILL.md', tool: 'prompt' }])
  })

  it('logs a skill file a shell command read', async () => {
    const parsed = codex.parseTranscript(
      await transcript('codex.jsonl'),
      join(HOME, codex.home.skillsDir),
    )
    expect(
      activationLog(parsed.toolCalls, { home: HOME, skillsDir: codex.home.skillsDir }),
    ).toEqual([{ skill: 'shell-style', file: 'SKILL.md', tool: 'command_execution' }])
  })

  it('counts no turn or tool call for reasoning or a harness error', () => {
    const text = [
      '{"type":"item.completed","item":{"id":"item_0","type":"error","message":"401 Unauthorized"}}',
      '{"type":"item.completed","item":{"id":"item_1","type":"reasoning","text":"Thinking."}}',
    ].join('\n')
    expect(codex.parseTranscript(text, '')).toMatchObject({ turns: 0, toolCalls: [] })
  })

  it('marks a run without a completed turn as incomplete', async () => {
    const text = (await transcript('codex.jsonl')).split('\n').slice(0, 5).join('\n')
    expect(codex.parseTranscript(text, join(HOME, codex.home.skillsDir)).completed).toBe(false)
  })
})
