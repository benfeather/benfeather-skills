/** A tool call, reduced to its name and every string it carried, where file paths are found. */
export interface ToolCall {
  readonly tool: string
  readonly text: string
}

/** Token counts, with cached input split out so harnesses compare like for like. */
export interface Tokens {
  /** Input tokens not read from the cache. */
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

/** What a harness's machine-readable transcript says happened. */
export interface Transcript {
  /** Whether the transcript reached the harness's end-of-run event. */
  readonly completed: boolean
  /** Model turns: requests to the model, as the harness counts them. */
  readonly turns: number
  readonly tokens: Tokens
  /** The harness's cost estimate in US dollars, or null when it reports none. */
  readonly costUsd: number | null
  /** The skills the harness said it loaded at start, or null when it doesn't say. */
  readonly visibleSkills: readonly string[] | null
  /** The MCP servers the harness said it loaded at start, or null when it doesn't say. */
  readonly mcpServers: readonly string[] | null
  readonly toolCalls: readonly ToolCall[]
}

/** A transcript with nothing in it. */
export const EMPTY_TRANSCRIPT: Transcript = {
  completed: false,
  turns: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: null,
  visibleSkills: null,
  mcpServers: null,
  toolCalls: [],
}

/**
 * Parses JSON Lines, skipping lines that are not JSON (a CLI's stray warnings).
 *
 * @param text - The transcript.
 * @returns Each parsed line.
 */
export function parseJsonLines(text: string): unknown[] {
  return text.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line) as unknown]
    } catch {
      return []
    }
  })
}
