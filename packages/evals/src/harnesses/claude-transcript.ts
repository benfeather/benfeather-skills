import { join } from 'node:path'

import { z } from 'zod'

import { EMPTY_TRANSCRIPT, parseJsonLines, type ToolCall, type Transcript } from '../transcript.ts'

const INIT = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  skills: z.array(z.string()),
  mcp_servers: z.array(z.object({ name: z.string() })),
})

const BUILTINS = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  skills: z.array(z.string()),
  plugins: z.array(z.object({ source: z.string() })),
})

const TOOL_USE = z.object({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: z.record(z.string(), z.unknown()),
})

const ASSISTANT = z.object({
  type: z.literal('assistant'),
  message: z.object({ content: z.array(z.unknown()) }),
})

const USER = z.object({
  type: z.literal('user'),
  message: z.object({ content: z.array(z.unknown()) }),
})

const TOOL_RESULT = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  is_error: z.boolean().default(false),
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

/** What decides whether a tool call opened anything. */
interface CallContext {
  /** Where the condition's skills sit. */
  readonly skillsRoot: string
  /** Whether each answered call failed, by the call's id. */
  readonly failed: ReadonlyMap<string, boolean>
}

/**
 * Reduces a tool call to the text paths are found in: a command's own text, else the input as
 * JSON. The Skill tool names a skill, not a path, so a call that loaded one becomes its
 * SKILL.md's path. A failed call opened nothing and carries no text, except a command, which may
 * have read files before the part that failed.
 *
 * @param call - The tool_use block.
 * @param context - Where the skills sit, and which calls failed.
 * @returns The tool call.
 */
function toToolCall(call: z.infer<typeof TOOL_USE>, context: CallContext): ToolCall {
  const { id, name: tool, input } = call
  const { command } = input
  if (typeof command === 'string') return { tool, text: command }
  const failed = context.failed.get(id)
  if (tool === 'Skill') {
    const { skill } = input
    const loaded = failed === false && typeof skill === 'string'
    return { tool, text: loaded ? join(context.skillsRoot, skill, 'SKILL.md') : '' }
  }
  return { tool, text: failed === true ? '' : JSON.stringify(input) }
}

/**
 * Lists the tool calls in an assistant event, or none for any other event.
 *
 * @param event - A transcript event.
 * @param context - Where the skills sit, and which calls failed.
 * @returns Its tool calls.
 */
function toolCallsIn(event: unknown, context: CallContext): ToolCall[] {
  const assistant = ASSISTANT.safeParse(event)
  if (!assistant.success) return []
  return assistant.data.message.content.flatMap((block) => {
    const call = TOOL_USE.safeParse(block)
    return call.success ? [toToolCall(call.data, context)] : []
  })
}

/**
 * Lists the tool results in a user event as entries of {@link CallContext.failed}, or none for
 * any other event.
 *
 * @param event - A transcript event.
 * @returns Each answered call's id, and whether it failed.
 */
function resultsIn(event: unknown): [string, boolean][] {
  const user = USER.safeParse(event)
  if (!user.success) return []
  return user.data.message.content.flatMap((block): [string, boolean][] => {
    const result = TOOL_RESULT.safeParse(block)
    return result.success ? [[result.data.tool_use_id, result.data.is_error]] : []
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
  const init = events.map((event) => INIT.safeParse(event)).find(({ success }) => success)
  const result = events.map((event) => RESULT.safeParse(event)).findLast(({ success }) => success)
  const visibleSkills = init?.data?.skills ?? null
  const failed = new Map(events.flatMap((event) => resultsIn(event)))
  const context = { skillsRoot, failed }
  const toolCalls = events.flatMap((event) => toolCallsIn(event, context))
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

const TURN_LIMIT = z.object({ type: z.literal('result'), subtype: z.literal('error_max_turns') })

/**
 * Tells whether `--max-turns` ended the session a `--output-format stream-json` transcript records.
 *
 * @param text - The transcript.
 * @returns True when it did.
 */
export function reachedMaxTurns(text: string): boolean {
  return parseJsonLines(text).some((event) => TURN_LIMIT.safeParse(event).success)
}

/** What Claude Code reported loading at start, beyond the condition. */
export interface ClaudeBuiltins {
  readonly skills: readonly string[]
  /** Plugin ids, such as `cc-plugin-verbs@builtin`. */
  readonly plugins: readonly string[]
}

/**
 * Reads the skills and plugins a `--output-format stream-json` transcript's init event lists.
 *
 * @param text - The transcript.
 * @returns Them, or undefined when the transcript has no init event.
 */
export function parseClaudeBuiltins(text: string): ClaudeBuiltins | undefined {
  const init = parseJsonLines(text)
    .map((event) => BUILTINS.safeParse(event))
    .find(({ success }) => success)?.data
  if (init === undefined) return undefined
  return { skills: init.skills, plugins: init.plugins.map(({ source }) => source) }
}
