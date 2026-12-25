import { z } from 'zod'

import { parseJsonLines } from './transcript.ts'

/** A shell command a run ran, and how it ended. */
export interface RanCommand {
  readonly command: string
  /**
   * `exit <code>`, or why there is no code: `refused` by the harness, `left running` in the
   * background or past its timeout, or `no result` when the transcript holds none.
   */
  readonly outcome: string
}

/** What a run said and did beyond its diff. */
export interface RunAccount {
  /** Its final reply, or null when it ended without one. */
  readonly reply: string | null
  readonly commands: readonly RanCommand[]
}

const CLAUDE_MESSAGE = z.object({
  type: z.enum(['assistant', 'user']),
  message: z.object({ content: z.array(z.unknown()) }),
})

const CLAUDE_COMMAND = z.object({
  type: z.literal('tool_use'),
  id: z.string(),
  input: z.object({ command: z.string() }),
})

const CLAUDE_ANSWER = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  is_error: z.boolean().default(false),
  content: z.union([z.string(), z.array(z.looseObject({ text: z.string().default('') }))]),
})

const CLAUDE_REPLY = z
  .object({ type: z.literal('result'), result: z.string() })
  .transform(({ result }) => result)

const CODEX_COMMAND = z.object({
  type: z.literal('item.completed'),
  item: z.object({
    type: z.literal('command_execution'),
    command: z.string(),
    exit_code: z.number().nullable(),
  }),
})

const CODEX_REPLY = z
  .object({
    type: z.literal('item.completed'),
    item: z.object({ type: z.literal('agent_message'), text: z.string() }),
  })
  .transform(({ item }) => item.text)

const REPLY = z.union([CLAUDE_REPLY, CODEX_REPLY])

const NO_RESULT = 'no result'

/** The {@link RanCommand.outcome} of a command its harness refused, which never ran. */
export const REFUSED = 'refused'

/** How Claude Code answers a command that is still running, which it doesn't mark as an error. */
const STILL_RUNNING =
  /^Command running in background|^Command did not complete within|moved to the background/mu

/** How Claude Code starts the answer of a command that failed. */
const EXIT_CODE = /^Exit code (?<code>\d+)/u

/**
 * Keeps the items a schema accepts, parsed.
 *
 * @param items - Events, or blocks of one.
 * @param schema - The schema.
 * @returns Each accepted item.
 */
function matching<T>(items: readonly unknown[], schema: z.ZodType<T>): T[] {
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

/**
 * Reads how a command ended from Claude Code's answer to it.
 *
 * @param answer - The command's tool result.
 * @returns Its {@link RanCommand.outcome}.
 */
function outcomeOf(answer: z.infer<typeof CLAUDE_ANSWER>): string {
  const { content, is_error: failed } = answer
  const text = typeof content === 'string' ? content : content.map((part) => part.text).join('\n')
  if (failed) {
    const code = EXIT_CODE.exec(text)?.groups?.['code']
    return code === undefined ? REFUSED : `exit ${code}`
  }
  return STILL_RUNNING.test(text) ? 'left running' : 'exit 0'
}

/**
 * Lists the shell commands in a Claude Code transcript, in order.
 *
 * @param events - The transcript's events.
 * @returns The commands.
 */
function claudeCommands(events: readonly unknown[]): RanCommand[] {
  const blocks = matching(events, CLAUDE_MESSAGE).flatMap(({ message }) => message.content)
  const outcomes = new Map(
    matching(blocks, CLAUDE_ANSWER).map((answer) => [answer.tool_use_id, outcomeOf(answer)]),
  )
  return matching(blocks, CLAUDE_COMMAND).map(({ id, input }) => ({
    command: input.command,
    outcome: outcomes.get(id) ?? NO_RESULT,
  }))
}

/**
 * Reads a run's final reply and the shell commands it ran from its transcript, whichever
 * harness wrote it.
 *
 * @param transcript - The run folder's transcript.
 * @returns The account.
 */
export function readAccount(transcript: string): RunAccount {
  const events = parseJsonLines(transcript)
  const codexCommands = matching(events, CODEX_COMMAND).map(({ item }) => ({
    command: item.command,
    outcome: item.exit_code === null ? NO_RESULT : `exit ${item.exit_code}`,
  }))
  return {
    reply: matching(events, REPLY).at(-1) ?? null,
    commands: [...claudeCommands(events), ...codexCommands],
  }
}
