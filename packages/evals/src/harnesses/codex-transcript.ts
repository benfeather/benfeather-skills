import { z } from 'zod'

import { EMPTY_TRANSCRIPT, parseJsonLines, type ToolCall, type Transcript } from '../transcript.ts'

const ITEM = z.looseObject({ type: z.string(), command: z.string().optional() })

const ITEM_COMPLETED = z.object({ type: z.literal('item.completed'), item: ITEM })

const TURN_COMPLETED = z.object({
  type: z.literal('turn.completed'),
  usage: z.object({
    input_tokens: z.number(),
    cached_input_tokens: z.number(),
    cache_write_input_tokens: z.number().default(0),
    output_tokens: z.number(),
  }),
})

/** Items that are the model thinking or talking, not calling a tool. */
const NOT_TOOLS = new Set(['reasoning', 'agent_message'])

/** Item fields that hold what a tool returned rather than what it was asked, so name no file it opened. */
const OUTPUT_FIELDS = new Set(['aggregated_output', 'result', 'output', 'error'])

/**
 * Reduces a completed item to a tool call: a command's own text, or the item's inputs.
 *
 * @param item - The completed item.
 * @returns The tool call.
 */
function toToolCall(item: z.infer<typeof ITEM>): ToolCall {
  const inputs = Object.fromEntries(Object.entries(item).filter(([key]) => !OUTPUT_FIELDS.has(key)))
  return { tool: item.type, text: item.command ?? JSON.stringify(inputs) }
}

/**
 * Reads `codex exec --json`'s transcript. Codex reports neither a cost nor its request
 * count, so turns are the tool calls and messages it made.
 *
 * @param text - The transcript.
 * @returns What it says happened.
 */
export function parseCodexTranscript(text: string): Transcript {
  let { tokens, completed, turns } = EMPTY_TRANSCRIPT
  const toolCalls: ToolCall[] = []
  for (const event of parseJsonLines(text)) {
    const item = ITEM_COMPLETED.safeParse(event)
    const turn = TURN_COMPLETED.safeParse(event)
    if (item.success && item.data.item.type !== 'reasoning') turns += 1
    if (item.success && !NOT_TOOLS.has(item.data.item.type))
      toolCalls.push(toToolCall(item.data.item))
    if (turn.success) {
      const { usage } = turn.data
      completed = true
      tokens = {
        input: tokens.input + usage.input_tokens - usage.cached_input_tokens,
        output: tokens.output + usage.output_tokens,
        cacheRead: tokens.cacheRead + usage.cached_input_tokens,
        cacheWrite: tokens.cacheWrite + usage.cache_write_input_tokens,
      }
    }
  }
  return { ...EMPTY_TRANSCRIPT, completed, turns, tokens, toolCalls }
}
