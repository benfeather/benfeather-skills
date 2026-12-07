import { join } from 'node:path'

import { z } from 'zod'

import { EMPTY_TRANSCRIPT, parseJsonLines, type ToolCall, type Transcript } from '../transcript.ts'

const INIT = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  skills: z.array(z.string()),
  mcp_servers: z.array(z.object({ name: z.string() })),
})

const TOOL_USE = z.object({
  type: z.literal('tool_use'),
  name: z.string(),
  input: z.record(z.string(), z.unknown()),
})

const ASSISTANT = z.object({
  type: z.literal('assistant'),
  message: z.object({ content: z.array(z.unknown()) }),
})

const RESULT = z.object({
  type: z.literal('result'),
  num_turns: z.number(),
  total_cost_usd: z.number(),
  usage: z.object({
    input_tokens: z.number(),
    output_tokens: z.number(),
    cache_read_input_tokens: z.number(),
    cache_creation_input_tokens: z.number(),
  }),
})

/**
 * Reduces a tool call to the text paths are found in. The Skill tool names a skill, not a
 * path, and loads its SKILL.md, so it becomes that file's path.
 *
 * @param call - The tool_use block.
 * @param skillsRoot - Where the condition's skills sit.
 * @returns The tool call.
 */
function toToolCall(call: z.infer<typeof TOOL_USE>, skillsRoot: string): ToolCall {
  const { skill } = call.input
  const text =
    call.name === 'Skill' && typeof skill === 'string'
      ? join(skillsRoot, skill, 'SKILL.md')
      : JSON.stringify(call.input)
  return { tool: call.name, text }
}

/**
 * Lists the tool calls in an assistant event, or none for any other event.
 *
 * @param event - A transcript event.
 * @param skillsRoot - Where the condition's skills sit.
 * @returns Its tool calls.
 */
function toolCallsIn(event: unknown, skillsRoot: string): ToolCall[] {
  const assistant = ASSISTANT.safeParse(event)
  if (!assistant.success) return []
  return assistant.data.message.content.flatMap((block) => {
    const call = TOOL_USE.safeParse(block)
    return call.success ? [toToolCall(call.data, skillsRoot)] : []
  })
}

/**
 * Reads Claude Code's `--output-format stream-json` transcript.
 *
 * @param text - The transcript.
 * @param skillsRoot - Where the condition's skills sit.
 * @returns What it says happened.
 */
export function parseClaudeTranscript(text: string, skillsRoot: string): Transcript {
  const events = parseJsonLines(text)
  const toolCalls = events.flatMap((event) => toolCallsIn(event, skillsRoot))
  const init = events.map((event) => INIT.safeParse(event)).find(({ success }) => success)
  const result = events.map((event) => RESULT.safeParse(event)).findLast(({ success }) => success)
  const visibleSkills = init?.data?.skills ?? null
  const mcpServers = init?.data?.mcp_servers.map(({ name }) => name) ?? null
  if (result?.data === undefined) {
    return { ...EMPTY_TRANSCRIPT, visibleSkills, mcpServers, toolCalls }
  }
  const { num_turns: turns, total_cost_usd: costUsd, usage } = result.data
  return {
    completed: true,
    turns,
    costUsd,
    tokens: {
      input: usage.input_tokens,
      output: usage.output_tokens,
      cacheRead: usage.cache_read_input_tokens,
      cacheWrite: usage.cache_creation_input_tokens,
    },
    visibleSkills,
    mcpServers,
    toolCalls,
  }
}
