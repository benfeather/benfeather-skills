import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

import { ToolError } from '../../core/context.ts'
import { present } from '../../core/narrow.ts'
import { define, z } from '../../core/operations.ts'

interface Entry {
  type: string
  message?: {
    id: string
    usage?: {
      input_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
  }
}

/** One agent's tokens: its turns, their total input, its average and largest context, its images. */
export interface AgentUsage {
  agent: string
  turns: number
  input: number
  averageContext: number
  maxContext: number
  images: number
}

/** The session a request names, or the directory's most recently changed one. */
function sessionName(directory: string, session: string | undefined): string {
  if (session !== undefined) {
    if (/^[\w-]+$/u.test(session) && existsSync(join(directory, `${session}.jsonl`))) return session
    throw new ToolError(
      'INVALID_ARGUMENT',
      `No Claude Code session ${session} in ${directory}: usage takes a session id, its JSONL log's name without .jsonl, or none for the latest. An operation's help is godot-dev <operation> --help.`,
    )
  }
  const name = readdirSync(directory)
    .filter((p) => p.endsWith('.jsonl'))
    .toSorted(
      (a, b) => statSync(join(directory, b)).mtimeMs - statSync(join(directory, a)).mtimeMs,
    )[0]
    ?.replace(/\.jsonl$/u, '')
  if (name === undefined || !/^[\w-]+$/u.test(name))
    throw new ToolError('SESSION_NOT_FOUND', 'No matching session.')
  return name
}

/** The session's own log and its sub-agents' logs. */
function sessionLogs(directory: string, session: string): string[] {
  const children = join(directory, session, 'subagents')
  const subagents = existsSync(children)
    ? readdirSync(children)
        .filter((p) => p.endsWith('.jsonl'))
        .map((p) => join(children, p))
    : []
  return [join(directory, `${session}.jsonl`), ...subagents]
}

/** Records one log line: an assistant turn's context size by message id, or a user turn's images. */
function readLine(line: string, usages: Map<string, number>): number {
  const entry = JSON.parse(line) as Entry
  const usage = entry.message?.usage
  if (entry.type === 'assistant' && usage)
    usages.set(
      present(entry.message, 'a message').id,
      (usage.input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0),
    )
  return entry.type === 'user' ? (line.match(/"type"\s*:\s*"image"/gu) ?? []).length : 0
}

function agentUsage(path: string): AgentUsage {
  const usages = new Map<string, number>()
  let images = 0
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line === '') continue
    try {
      images += readLine(line, usages)
    } catch {
      /* A live session may have an incomplete final JSONL line. */
    }
  }
  const total = [...usages.values()].reduce((a, b) => a + b, 0)
  return {
    agent: basename(path, '.jsonl'),
    turns: usages.size,
    input: total,
    averageContext: usages.size > 0 ? Math.round(total / usages.size) : 0,
    maxContext: Math.max(0, ...usages.values()),
    images,
  }
}

/** Each agent's tokens in a session whose logs are in a directory, the largest input first. */
export function sessionUsage(directory: string, session?: string): AgentUsage[] {
  if (!existsSync(directory))
    throw new ToolError(
      'SESSION_LOGS_UNAVAILABLE',
      'No Claude session logs exist for this project.',
    )
  return sessionLogs(directory, sessionName(directory, session))
    .map((path) => agentUsage(path))
    .toSorted((a, b) => b.input - a.input)
}

define({
  name: 'usage',
  description:
    "Summarize a Claude Code session's tokens per agent (turns, input, average and largest context, images) from its local logs. Use it to see what a session and its sub-agents cost.",
  schema: z
    .object({
      session: z
        .string()
        .optional()
        .describe(
          "Session id, its JSONL log's name without .jsonl; omitted, the project's most recently changed session. Not an operation: an operation's help is godot-dev <operation> --help.",
        ),
    })
    .strict(),
  positional: ['session'],
  handler: (ctx, input) =>
    sessionUsage(
      join(homedir(), '.claude/projects', ctx.ws.mainRoot.replaceAll(/[/.]/gu, '-')),
      input.session,
    ),
})
