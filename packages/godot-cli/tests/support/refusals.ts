// What a refusal table needs: the message an act refuses with, and what counts as naming its fix.
import { ToolError } from '@benfeather-skills/engine-runtime'

/**
 * The message a refusal gives; fails the test when the act refuses nothing.
 * @param act - The work.
 * @returns The message a refusal gives.
 */
export function refusal(act: () => unknown): string {
  try {
    act()
  } catch (error) {
    if (error instanceof ToolError) return error.message
    throw error
  }
  throw new Error('the act refused nothing')
}

/**
 * The message an async act refuses with; fails the test when it refuses nothing.
 * @param act - The work.
 * @returns The message an async act refuses with.
 */
export async function refusalOf(act: () => Promise<unknown>): Promise<string> {
  try {
    await act()
  } catch (error) {
    if (error instanceof ToolError) return error.message
    throw error
  }
  throw new Error('the act refused nothing')
}

/**
 * A fix: a flag, a command in backticks, or a clause opening on a verb the agent acts on ("run
 * merge check again", "; stage the change with git add first").
 */
export const namesFix =
  /--[a-z]|`[^`]+`|(?:^|[.;:]\s+|,\s+(?:then\s+)?|\bor\s+)(?:run|give|name|commit|stage|edit|make|delete|take|compare|fix|change|list|stash|use|add|cut|find)\b/iu
