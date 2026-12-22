// A checker that reads each script by itself (gdformat --check, gdlint), run over many scripts as
// several processes at once whose outputs join into the one a single process would print.
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

import { type ProcessResult, run } from '@benfeather-skills/engine-runtime'

import { valueAt } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { sideBySide } from '../core/side-by-side.ts'

/** The least source, in bytes, worth a process of its own: under a second of a checker's work. */
const leastPart = 64 * 1024
/** The most parts: verify lints and formats beside the engine's import, so each takes a quarter of the
 * cores. More only slow each other, and the import. */
const mostParts = Math.max(2, Math.floor(availableParallelism() / 4))
/** How much of the joined output a result keeps, as run's does. */
const keptOutput = 16000

/**
 * The files in runs of neighbours, each of about the same size in bytes.
 * @param root - The folder their paths are relative to.
 * @param files - The files.
 * @returns The runs, in order; one alone for little source.
 */
function partsOf(root: string, files: readonly string[]): string[][] {
  const sizes = files.map(
    (file) => statSync(join(root, file), { throwIfNoEntry: false })?.size ?? 0,
  )
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const count = Math.max(1, Math.min(mostParts, Math.floor(total / leastPart)))
  if (count === 1) return [[...files]]
  const parts: string[][] = Array.from({ length: count }, () => [])
  let before = 0
  for (const [index, file] of files.entries()) {
    parts[Math.min(count - 1, Math.floor((before * count) / total))]?.push(file)
    before += valueAt(sizes, index)
  }
  return parts.filter((part) => part.length > 0)
}

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

const sumOf = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].reduce((sum, match) => sum + Number(match[1]), 0)

/** gdformat's and gdlint's closing lines, which count what one process checked. */
const closing =
  /^(?:(?:\d+ files? would be reformatted, )?\d+ files? would be left unchanged\.?|Failure: \d+ problems? found|Success: no problems found)\n/gmu

/**
 * The parts' outputs as one process prints them: their closing lines, where they are gdtoolkit's,
 * become one that counts them all.
 * @param outputs - Each part's whole output, in order.
 * @returns The joined output.
 */
export function joinOutputs(outputs: readonly string[]): string {
  const text = outputs.join('')
  const body = text.replaceAll(closing, '')
  const problems = sumOf(text, /^Failure: (\d+) problems? found$/gmu)
  if (problems > 0) return `${body}Failure: ${counted(problems, 'problem')} found\n`
  const unchanged = sumOf(text, /(\d+) files? would be left unchanged\.?$/gmu)
  const reformatted = sumOf(text, /^(\d+) files? would be reformatted, /gmu)
  if (reformatted > 0)
    return `${body}${counted(reformatted, 'file')} would be reformatted, ${counted(unchanged, 'file')} would be left unchanged.\n`
  if (unchanged > 0) return `${body}${counted(unchanged, 'file')} would be left unchanged\n`
  return body === text ? text : `${body}Success: no problems found\n`
}

/**
 * Runs a checker over the files, as several processes at once when they hold much source.
 * @param ctx - The operation's context.
 * @param command - The checker and its options, which the files follow.
 * @param files - The files, as paths in the checkout.
 * @param log - The log to write its output to, if any.
 * @returns The result one process over every file gives: a failure's is the first failed part's.
 */
export async function checkInParts(
  ctx: Pick<Context, 'ws' | 'env' | 'signal'>,
  command: readonly string[],
  files: readonly string[],
  log?: string,
): Promise<ProcessResult> {
  const options = { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal }
  const parts = partsOf(ctx.ws.root, files)
  if (parts.length === 1)
    return run([...command, ...files], { ...options, ...(log === undefined ? {} : { log }) })
  const results = await sideBySide(parts, async (part, index) => {
    if (log === undefined) return run([...command, ...part], { ...options, maxOutput: Infinity })
    // A file takes both of a process's streams in the order it writes them, as the one log does.
    const partLog = `${log}.${index}`
    const result = await run([...command, ...part], { ...options, log: partLog })
    const output = readFileSync(partLog, 'utf8')
    rmSync(partLog)
    return { ...result, output }
  })
  const output = joinOutputs(results.map((result) => result.output))
  if (log !== undefined) writeFileSync(log, output, { mode: 0o600 })
  const failed = results.find((result) => result.exitCode !== 0 || result.timedOut)
  return {
    ...(failed ?? { exitCode: 0, timedOut: false }),
    command: [...command, ...files],
    output: output.slice(-keptOutput),
    ...(output.length > keptOutput ? { truncated: true } : {}),
    log: log ?? null,
  }
}
