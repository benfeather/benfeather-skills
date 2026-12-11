import { z } from 'zod'

import { renderValue } from '../core/render.ts'
import { runLinesText } from './run-output.ts'

/** The fields of a passed engine run's result that its text shows apart from the rest. */
const shownRun = z
  .object({
    lines: z.array(z.string()),
    linesCut: z.number(),
    grep: z.string().optional(),
  })
  .loose()

/** Fields the text leaves out: the shown lines, apart, and what is the same for every passed run. */
const hidden = new Set(['lines', 'linesCut', 'grep', 'output', 'command', 'exitCode', 'timedOut'])

/**
 * A passed engine run as text: its own lines (those its grep matched, or its output without the
 * engine's boilerplate) in place of its output's tail, then the rest of the result, its log among
 * them; its command, exit code and timeout, the same for every passed run, stay in the JSON.
 *
 * @param data - The engine run's result
 * @returns A passed engine run as text.
 */
export function engineRunText(data: unknown): string {
  const parsed = shownRun.safeParse(data)
  if (!parsed.success) return renderValue(data)
  const { lines, linesCut, grep } = parsed.data
  const rest = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => !hidden.has(key)))
  return `${runLinesText({ lines, linesCut }, grep)}\n${renderValue(rest)}`
}
