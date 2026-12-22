import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import {
  ToolError,
  type ProcessResult,
  requireSuccess,
  run,
} from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import type { Context } from '../core/operations.ts'
import { checkInParts } from './check-in-parts.ts'
import { overflowingConstructors } from './constructor-width.ts'
import { lintSettings, type LintConfig } from './line-limit.ts'
import { overLongLines, type OverLongLine } from './over-long-lines.ts'
import { rewrapFiles } from './rewrap-files.ts'

// gdscript-formatter can take more than one pass to settle a line (a long ternary split with a
// backslash on the first, put in parentheses on the second), and a rewrapped comment can move code
// it reformats: format until the check passes, a few passes at most.
const FORMAT_PASSES = 3

// gdscript-formatter 0.27 writes lines past the width it is given by what it leaves out of its
// measure: the comma ending a list item it joins, and _init's return suffix.
const listItemMiss = ','.length
const constructorMiss = ' -> void:'.length

type WidthBatch = readonly [width: number | undefined, paths: readonly string[]]
type WidthBatches = (
  paths: readonly string[],
) => readonly WidthBatch[] | Promise<readonly WidthBatch[]>

function widthArgs(width: number | undefined): readonly string[] {
  return width === undefined ? [] : ['--max-line-length', String(width)]
}

async function runFormatter(
  ctx: Context,
  paths: readonly string[],
  { check, lint }: Readonly<{ check: boolean; lint: LintConfig }>,
): Promise<void> {
  const { gdscript: command, lint: linter } = config(ctx.ws).format
  const sized = basename(command[0]) === 'gdscript-formatter' && basename(linter[0]) === 'gdlint'
  if (!sized || lint.disable.includes('max-line-length'))
    return formatBatch(ctx, paths, check, { command, lint })
  const width = lint['max-line-length']
  const widthFlag = command.findLastIndex(
    (arg) => arg === '--max-line-length' || arg.startsWith('--max-line-length='),
  )
  const inlineWidth = command[widthFlag]?.split('=')[1]
  const configured = widthFlag > 0 ? Number(inlineWidth ?? command[widthFlag + 1]) : Infinity
  const fullWidth = Math.max(1, Math.min(configured, width - listItemMiss))
  const narrowWidth = Math.max(1, width - constructorMiss)
  if (narrowWidth >= fullWidth)
    return formatBatch(ctx, paths, check, {
      command,
      lint,
      batchesFor: (files) => [[fullWidth, files]],
    })

  const full = [...command, ...widthArgs(fullWidth)]
  const batchesFor: WidthBatches = async (files) => {
    const overflow = await overflowingConstructors(ctx, files, full, lint)
    return [
      [fullWidth, files.filter((path) => !overflow.has(path))],
      [narrowWidth, [...overflow]],
    ]
  }
  await formatBatch(ctx, paths, check, { command, lint, batchesFor })
}

/**
 * Runs the formatter over files: a check in parts at once, a rewrite as one process.
 * @param ctx - The operation's context.
 * @param formatter - The formatter and its options, which the files follow.
 * @param paths - The files.
 * @param logged - The log to write its output to, if any.
 * @returns The formatter's result.
 */
function formatted(
  ctx: Context,
  formatter: readonly string[],
  paths: readonly string[],
  logged: Readonly<{ log?: string }>,
): Promise<ProcessResult> {
  if (formatter.includes('--check')) return checkInParts(ctx, formatter, paths, logged.log)
  const options = { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal }
  return run([...formatter, ...paths], { ...options, ...logged })
}

/** How a batch is formatted: the formatter's command, the lint limits, and the width per file. */
interface BatchOptions {
  readonly command: readonly string[]
  readonly lint: LintConfig
  readonly batchesFor?: WidthBatches
}

/** Runs the formatter over files, a run per width, and answers with the first run that failed. */
type FormatterRuns = (
  files: readonly string[],
  flags: readonly string[],
  logSuffix?: string,
) => Promise<ProcessResult | undefined>

function formatterRuns(
  ctx: Context,
  { command, batchesFor = (files) => [[undefined, files]] }: BatchOptions,
): FormatterRuns {
  return async (files, flags, logSuffix) => {
    for (const [width, paths] of await batchesFor(files)) {
      if (paths.length === 0) continue
      const name = width === undefined ? 'gdscript_format' : `gdscript_format_${width}`
      const log = ctx.job && logSuffix !== undefined ? { log: ctx.job.log(name + logSuffix) } : {}
      const formatter = [...command, ...widthArgs(width), ...flags]
      // oxlint-disable-next-line eslint/no-await-in-loop -- one formatter run per width, in turn
      const result = await formatted(ctx, formatter, paths, log)
      if (result.exitCode !== 0 || result.timedOut) return result
    }
    return undefined
  }
}

async function formatBatch(
  ctx: Context,
  gd: readonly string[],
  check: boolean,
  batch: BatchOptions,
): Promise<void> {
  const failure = formatterRuns(ctx, batch)
  if (check) {
    const failed = await failure(gd, ['--check'], '')
    if (failed) requireSuccess(failed)
    return
  }
  const contents = () => gd.map((path) => readFileSync(join(ctx.ws.root, path), 'utf8'))
  for (let pass = 1; pass <= FORMAT_PASSES; pass++) {
    const before = contents()
    // oxlint-disable-next-line eslint/no-await-in-loop -- each pass formats the last pass's output
    const failed = await failure(gd, [], `_${pass}`)
    if (failed) requireSuccess(failed)
    rewrapFiles(ctx.ws, gd, { check: false, lint: batch.lint })
    // A pass that changed nothing has settled, without starting the formatter again to say so.
    if (Bun.deepEquals(before, contents())) return
    // oxlint-disable-next-line eslint/no-await-in-loop -- each pass checks its own output
    if (!(await failure(gd, ['--check']))) return
  }
  throw await unsettledError(gd, failure)
}

/**
 * The failure of a formatter that kept changing files, naming those it still changes.
 * @param gd - The files formatted.
 * @param failure - The formatter's runs.
 * @returns The error.
 */
async function unsettledError(gd: readonly string[], failure: FormatterRuns): Promise<ToolError> {
  const unsettled: string[] = []
  // oxlint-disable-next-line eslint/no-await-in-loop -- one formatter process at a time
  for (const file of gd) if (await failure([file], ['--check'])) unsettled.push(file)
  const files = unsettled.length > 0 ? unsettled : gd
  return new ToolError(
    'FORMAT_UNSETTLED',
    `The GDScript formatter kept changing ${files.join(', ')} through ${FORMAT_PASSES} passes without settling. Reshape the lines it rewrites on each pass (git diff shows them), such as a long expression split by hand, and format again.`,
    { files },
  )
}

/**
 * Formats the scripts at `paths` with the project's GDScript formatter, sized to its gdlint line
 * limit, wrapping the comments past that limit and formatting again until the output settles; with
 * `check` only reports.
 *
 * @param ctx - The operation's context.
 * @param paths - The paths.
 * @param check - Whether only to check.
 * @returns The lines still past the limit, which only a hand edit fixes.
 * @throws ToolError FORMAT_FAILED when `check` finds comments format would wrap, FORMAT_UNSETTLED
 *   when the formatter keeps changing a file.
 */
export async function formatGdscript(
  ctx: Context,
  paths: readonly string[],
  check: boolean,
): Promise<OverLongLine[]> {
  const lint = lintSettings(ctx.ws.root)
  // format wraps long comments, which the GDScript formatter's own check never measures.
  const unwrapped = check ? rewrapFiles(ctx.ws, paths, { check: true, lint }) : []
  if (unwrapped.length > 0)
    throw new ToolError(
      'FORMAT_FAILED',
      `${unwrapped.join(', ')} hold long comment lines that format rewraps: run format on them.`,
      { files: unwrapped },
    )
  await runFormatter(ctx, paths, { check, lint })
  return overLongLines(ctx.ws, paths, lint)
}
