import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { git, ToolError, type Workspace, requireSuccess, run } from 'dev-runtime'
import { z } from 'zod'

import { config, toolBin } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { describedFiles, projectScripts, selectFiles } from './checks.ts'
import { rewrapComments } from './rewrap.ts'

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

function rewrapFiles(ws: Workspace, paths: readonly string[]): void {
  for (const path of paths) {
    const full = localPath(ws, path, true)
    writeFileSync(full, rewrapComments(readFileSync(full, 'utf8')))
  }
}

// gdscript-formatter can take more than one pass to settle a line (a long ternary split with a
// backslash on the first, put in parentheses on the second), and a rewrapped comment can move code
// it reformats: format until the check passes, a few passes at most.
const FORMAT_PASSES = 3

const lintConfig = z.object({
  'max-line-length': z.number().int().positive().default(100),
  'disable': z.array(z.string()).default([]),
})

function lintWidth(root: string): number | undefined {
  // gdlint searches upward from its working directory, preferring gdlintrc at each level.
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    const path = ['gdlintrc', '.gdlintrc']
      .map((name) => join(dir, name))
      .find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile() === true)
    if (path === undefined) continue
    const settings = lintConfig.parse(Bun.YAML.parse(readFileSync(path, 'utf8')))
    return settings.disable.includes('max-line-length') ? undefined : settings['max-line-length']
  }
  return lintConfig.parse({})['max-line-length']
}

function constructorWidth(ws: Workspace, path: string, width: number): number {
  // gdscript-formatter 0.27 measures _init's parameters without the suffix on the same
  // line. Leave room for the longest constructor suffix, even when the signature is split.
  const source = readFileSync(localPath(ws, path, true), 'utf8')
  return /^[\t ]*func[\t ]+_init[\t ]*\(/mu.test(source)
    ? Math.max(1, width - ' -> void:'.length)
    : width
}

async function formatGdscript(
  ctx: Context,
  paths: readonly string[],
  check: boolean,
): Promise<void> {
  const { gdscript, lint } = config(ctx.ws).format
  const width =
    basename(gdscript[0] ?? '') === 'gdscript-formatter' && basename(lint[0] ?? '') === 'gdlint'
      ? lintWidth(ctx.ws.root)
      : undefined
  if (width === undefined) {
    await formatBatch(ctx, paths, check, { command: gdscript, logName: 'gdscript_format' })
    return
  }

  const widthFlag = gdscript.lastIndexOf('--max-line-length')
  const configured = widthFlag > 0 ? Number(gdscript[widthFlag + 1]) : Infinity
  const batches = Map.groupBy(paths, (path) =>
    Math.min(configured, constructorWidth(ctx.ws, path, width)),
  )
  for (const [limit, files] of batches) {
    await formatBatch(ctx, files, check, {
      command: [...gdscript, '--max-line-length', String(limit)],
      logName: `gdscript_format_${limit}`,
    })
  }
}

async function formatBatch(
  ctx: Context,
  gd: readonly string[],
  check: boolean,
  { command, logName }: Readonly<{ command: readonly string[]; logName: string }>,
): Promise<void> {
  const options = { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal }
  const log = (name: string) => (ctx.job ? { log: ctx.job.log(name) } : {})
  if (check) {
    requireSuccess(await run([...command, '--check', ...gd], { ...options, ...log(logName) }))
    return
  }
  for (let pass = 1; pass <= FORMAT_PASSES; pass++) {
    requireSuccess(await run([...command, ...gd], { ...options, ...log(`${logName}_${pass}`) }))
    rewrapFiles(ctx.ws, gd)
    if ((await run([...command, '--check', ...gd], options)).exitCode === 0) return
  }
  const unsettled: string[] = []
  for (const file of gd)
    if ((await run([...command, '--check', file], options)).exitCode !== 0) unsettled.push(file)
  const files = unsettled.length > 0 ? unsettled : gd
  throw new ToolError(
    'FORMAT_UNSETTLED',
    `The GDScript formatter kept changing ${files.join(', ')} through ${FORMAT_PASSES} passes without settling. Reshape the lines it rewrites on each pass (git diff shows them), such as a long expression split by hand, and format again.`,
    { files },
  )
}

export function formatFiles(
  ctx: Context,
  input: Readonly<{ files: readonly string[]; changed: boolean; check: boolean }>,
): Promise<unknown> {
  return formatPaths(ctx, selectFiles(ctx.ws, input), input.check)
}

/** Format, or with `check` only report, exactly these first-party paths; none formats nothing. */
export async function formatPaths(
  ctx: Context,
  paths: readonly string[],
  check: boolean,
): Promise<unknown> {
  const gd = projectScripts(paths)
  const text = paths.filter(
    (p) => /\.(md|json|ya?ml|toml|css|ts|js|nix)$/u.test(p) && !p.endsWith('.nix'),
  )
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
    'Format GDScript (rewrapping long comments), Markdown, JSON, YAML, TOML, CSS and TypeScript, and sort JSON keys. Run it on the files you changed before committing; check:true only reports, as the gate does. It waits its turn while another job holds the checkout (1800 s by default, the length of a scenario run; wait sets it), then fails with RESOURCE_BUSY naming that job. After writing GDScript it formats again until the output settles, and fails naming the file when the formatter keeps changing it (FORMAT_UNSETTLED). It refuses, changing nothing, while a file holds git conflict markers or is unmerged (FORMAT_CONFLICTED).',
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
    rewrapFiles(ctx.ws, input.files)
    return { files: input.files }
  },
})
