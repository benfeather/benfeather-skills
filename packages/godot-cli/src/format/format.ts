import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import {
  git,
  ToolError,
  type ProcessResult,
  type Workspace,
  requireSuccess,
  run,
} from 'dev-runtime'
import { z } from 'zod'

import { describedFiles, projectScripts, selectFiles } from '../checks/checks.ts'
import { config, toolBin } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { rewrapFiles } from './rewrap-files.ts'

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortedJson(item))
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, v]) => [key, sortedJson(v)]),
    )
  return value
}

export function jsonSort(ws: Workspace, paths: readonly string[], check: boolean): string[] {
  const bad: string[] = []
  for (const path of paths.filter(
    (p) =>
      p.endsWith('.json') && p.split('/').at(-1) !== 'package.json' && !p.startsWith('.vscode/'),
  )) {
    const full = localPath(ws, path, true)
    let value: unknown
    try {
      value = JSON.parse(readFileSync(full, 'utf8'))
    } catch {
      bad.push(`${path}: not plain JSON`)
      continue
    }
    const sorted = sortedJson(value)
    if (JSON.stringify(value) === JSON.stringify(sorted)) continue
    if (check) bad.push(`${path}: keys out of order`)
    else writeFileSync(full, `${JSON.stringify(sorted, null, 2)}\n`)
  }
  return bad
}

const conflictMarker = /^(<<<<<<<|=======|>>>>>>>)( |$)/mu

/**
 * The paths git lists as unmerged or that hold a conflict-marker line: formatting one rewrites its
 * markers (Markdown nests `>>>>>>>` into blockquotes), so a half-resolved file passes as resolved.
 */
export function conflicted(ws: Workspace, paths: readonly string[]): string[] {
  let listed = ''
  try {
    listed = git(ws.root, ['diff', '--name-only', '--diff-filter=U'])
  } catch {
    // Not a git checkout: nothing is unmerged.
  }
  const unmerged = new Set(listed.split('\n'))
  return paths.filter((path) => {
    if (unmerged.has(path)) return true
    const full = localPath(ws, path, true)
    return existsSync(full) && conflictMarker.test(readFileSync(full, 'utf8'))
  })
}

// gdscript-formatter can take more than one pass to settle a line (a long ternary split with a
// backslash on the first, put in parentheses on the second), and a rewrapped comment can move code
// it reformats: format until the check passes, a few passes at most.
const FORMAT_PASSES = 3

const lintConfig = z.object({
  'max-line-length': z.number().int().positive().default(100),
  'tab-characters': z.number().int().nonnegative().default(1),
  'disable': z.array(z.string()).readonly().default([]),
})

type LintConfig = Readonly<z.infer<typeof lintConfig>>

function lintSettings(root: string): LintConfig {
  // gdlint searches upward from its working directory, preferring gdlintrc at each level.
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    const path = ['gdlintrc', '.gdlintrc']
      .map((name) => join(dir, name))
      .find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile() === true)
    if (path === undefined) continue
    return lintConfig.parse(Bun.YAML.parse(readFileSync(path, 'utf8')))
  }
  return lintConfig.parse({})
}

const constructorDeclaration = /^[\t ]*func[\t ]+_init[\t ]*\(/mu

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

async function overflowingConstructor(
  ctx: Context,
  path: string,
  command: readonly string[],
  { output, lint }: Readonly<{ output: string; lint: LintConfig }>,
): Promise<boolean> {
  const source = readFileSync(localPath(ctx.ws, path, true), 'utf8')
  if (!constructorDeclaration.test(source)) return false

  // Keep the real path for EditorConfig and keep the preview's stdout apart from diagnostics.
  const redirect = 'output=$1; shift; exec "$@" > "$output"'
  const args = [...command, '--stdout', path]
  const preview = await run(['sh', '-c', redirect, 'format-preview', output, ...args], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
  })
  // The normal batch handles formatter failures and exclusions.
  if (preview.exitCode !== 0 || preview.timedOut) return false

  const tab = ' '.repeat(lint['tab-characters'])
  return readFileSync(output, 'utf8')
    .split(/\r?\n/u)
    .some(
      (line) =>
        constructorDeclaration.test(line) &&
        Array.from(line.replaceAll('\t', tab)).length > lint['max-line-length'],
    )
}

async function formatGdscript(
  ctx: Context,
  paths: readonly string[],
  check: boolean,
): Promise<void> {
  const { gdscript: command, lint: linter } = config(ctx.ws).format
  const lint =
    basename(command[0] ?? '') === 'gdscript-formatter' && basename(linter[0] ?? '') === 'gdlint'
      ? lintSettings(ctx.ws.root)
      : undefined
  if (lint === undefined || lint.disable.includes('max-line-length'))
    return formatBatch(ctx, paths, check, { command })
  const width = lint['max-line-length']
  const widthFlag = command.findLastIndex(
    (arg) => arg === '--max-line-length' || arg.startsWith('--max-line-length='),
  )
  const inlineWidth = command[widthFlag]?.split('=')[1]
  const configured = widthFlag > 0 ? Number(inlineWidth ?? command[widthFlag + 1]) : Infinity
  const fullWidth = Math.max(1, Math.min(configured, width - listItemMiss))
  const narrowWidth = Math.max(1, width - constructorMiss)
  if (narrowWidth >= fullWidth)
    return formatBatch(ctx, paths, check, { command, batchesFor: (files) => [[fullWidth, files]] })

  const full = [...command, ...widthArgs(fullWidth)]
  const directory = mkdtempSync(join(tmpdir(), 'godot-dev-format-'))
  const output = join(directory, 'preview.gd')
  try {
    const batchesFor: WidthBatches = async (files) => {
      const normal: string[] = []
      const overflow: string[] = []
      for (const path of files) {
        if (await overflowingConstructor(ctx, path, full, { output, lint })) overflow.push(path)
        else normal.push(path)
      }
      return [
        [fullWidth, normal],
        [narrowWidth, overflow],
      ]
    }
    await formatBatch(ctx, paths, check, { command, batchesFor })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

async function formatBatch(
  ctx: Context,
  gd: readonly string[],
  check: boolean,
  {
    command,
    batchesFor = (files) => [[undefined, files]],
  }: Readonly<{
    command: readonly string[]
    batchesFor?: WidthBatches
  }>,
): Promise<void> {
  const options = { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal }
  const failure = async (
    files: readonly string[],
    flags: readonly string[],
    logSuffix?: string,
  ): Promise<ProcessResult | undefined> => {
    for (const [width, paths] of await batchesFor(files)) {
      if (paths.length === 0) continue
      const name = width === undefined ? 'gdscript_format' : `gdscript_format_${width}`
      const log = ctx.job && logSuffix !== undefined ? { log: ctx.job.log(name + logSuffix) } : {}
      const result = await run([...command, ...widthArgs(width), ...flags, ...paths], {
        ...options,
        ...log,
      })
      if (result.exitCode !== 0 || result.timedOut) return result
    }
    return undefined
  }
  if (check) {
    const failed = await failure(gd, ['--check'], '')
    if (failed) requireSuccess(failed)
    return
  }
  for (let pass = 1; pass <= FORMAT_PASSES; pass++) {
    const failed = await failure(gd, [], `_${pass}`)
    if (failed) requireSuccess(failed)
    rewrapFiles(ctx.ws, gd, false)
    if (!(await failure(gd, ['--check']))) return
  }
  const unsettled: string[] = []
  for (const file of gd) if (await failure([file], ['--check'])) unsettled.push(file)
  const files = unsettled.length > 0 ? unsettled : gd
  throw new ToolError(
    'FORMAT_UNSETTLED',
    `The GDScript formatter kept changing ${files.join(', ')} through ${FORMAT_PASSES} passes without settling. Reshape the lines it rewrites on each pass (git diff shows them), such as a long expression split by hand, and format again.`,
    { files },
  )
}

const formattedText = (path: string) => /\.(md|json|ya?ml|toml|css|ts|js)$/u.test(path)

export function formatFiles(
  ctx: Context,
  input: Readonly<{ files: readonly string[]; changed: boolean; check: boolean }>,
): Promise<unknown> {
  const selected = selectFiles(ctx.ws, input, (p) => p.endsWith('.gd') || formattedText(p))
  return formatPaths(ctx, selected, input.check)
}

/** Format, or with `check` only report, exactly these first-party paths; none formats nothing. */
export async function formatPaths(
  ctx: Context,
  paths: readonly string[],
  check: boolean,
): Promise<unknown> {
  const gd = projectScripts(paths)
  const text = paths.filter((p) => formattedText(p))
  const marked = check ? [] : conflicted(ctx.ws, [...gd, ...text])
  if (marked.length > 0)
    throw new ToolError(
      'FORMAT_CONFLICTED',
      `${marked.join(', ')} still hold git conflict markers or are unmerged; formatting would rewrite the markers. Resolve them (git add marks one resolved), then format again.`,
      { files: marked },
    )
  const profile = config(ctx.ws)
  const errors = profile.format.sortJson ? jsonSort(ctx.ws, paths, check) : []
  if (errors.length > 0) throw new ToolError('FORMAT_FAILED', 'JSON keys are not sorted.', errors)
  // format rewraps long comments, which the GDScript formatter's own check never measures.
  const unwrapped = check ? rewrapFiles(ctx.ws, gd, true) : []
  if (unwrapped.length > 0)
    throw new ToolError(
      'FORMAT_FAILED',
      `${unwrapped.join(', ')} hold long comment lines that format rewraps: run format on them.`,
      { files: unwrapped },
    )
  if (gd.length > 0) await formatGdscript(ctx, gd, check)
  if (text.length > 0)
    requireSuccess(
      await run([toolBin('oxfmt'), ...(check ? ['--check'] : []), ...text], {
        cwd: ctx.ws.root,
        env: ctx.env,
        signal: ctx.signal,
        ...(ctx.job ? { log: ctx.job.log('oxfmt') } : {}),
      }),
    )
  return { files: paths.length, check }
}

define({
  name: 'format',
  description:
    'Format GDScript (rewrapping long comments), Markdown, JSON, YAML, TOML, CSS and TypeScript, and sort JSON keys. Run it on the files you changed before committing; check:true only reports, as the gate does, failing FORMAT_FAILED naming each script whose comments format would rewrap. It waits its turn while another job holds the checkout (1800 s by default, the length of a scenario run; wait sets it), then fails with RESOURCE_BUSY naming that job. After writing GDScript it formats again until the output settles, and fails naming the file when the formatter keeps changing it (FORMAT_UNSETTLED). It refuses, changing nothing, while a file holds git conflict markers or is unmerged (FORMAT_CONFLICTED).',
  schema: z
    .object({
      ...describedFiles,
      check: z
        .boolean()
        .default(false)
        .describe('Report unformatted files and leave them alone; false rewrites them in place.'),
      wait: z.coerce
        .number()
        .nonnegative()
        .default(1800)
        .describe(
          'Seconds to wait for the checkout lease while another job (a scenario run, a gate) holds it, naming that holder, before failing with RESOURCE_BUSY. Default 1800, long enough for a scenario run.',
        ),
    })
    .strict(),
  positional: ['files'],
  job: true,
  exclusive: true,
  leaseWaitMs: (input) => input.wait * 1000,
  dev: true,
  handler: formatFiles,
})
define({
  name: 'format comments',
  description:
    'Rewrap the GDScript comment paragraphs that run past 100 columns, which the formatter leaves alone, keeping code examples, runner directives and codeblocks as they are and each list item (## - or ## 1. with its continuation lines, indented under the marker) whole, hanging under its marker; format already does this for the scripts it formats.',
  schema: z
    .object({
      files: z
        .array(z.string())
        .min(1)
        .describe('Scripts to rewrap in place, relative to the project root.'),
    })
    .strict(),
  positional: ['files'],
  exclusive: true,
  handler: (ctx, input) => {
    rewrapFiles(ctx.ws, input.files, false)
    return { files: input.files }
  },
})
