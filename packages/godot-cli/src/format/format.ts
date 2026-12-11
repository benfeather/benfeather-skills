import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import {
  git,
  ToolError,
  type Workspace,
  requireSuccess,
  run,
} from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { describedFiles, projectScripts, selectFiles } from '../checks/checks.ts'
import { config, toolBin } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { formatGdscript } from './format-gdscript.ts'
import { lintSettings } from './line-limit.ts'
import { rewrapFiles } from './rewrap-files.ts'

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortedJson(item))
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => Number(a > b) - Number(a < b))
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
 * @param ws - The checkout.
 * @param paths - The paths.
 * @returns The paths git lists as unmerged or that hold a conflict-marker line.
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

const formattedText = (path: string) => /\.(md|json|ya?ml|toml|css|ts|js)$/u.test(path)

export function formatFiles(
  ctx: Context,
  input: Readonly<{ files: readonly string[]; changed: boolean; check: boolean }>,
): Promise<unknown> {
  const selected = selectFiles(ctx.ws, input, (p) => p.endsWith('.gd') || formattedText(p))
  return formatPaths(ctx, selected, input.check)
}

/**
 * Format, or with `check` only report, exactly these first-party paths; none formats nothing.
 * @param ctx - The operation's context.
 * @param paths - The paths.
 * @param check - Whether only to check.
 * @returns What it gives.
 */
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
  const overLong = gd.length > 0 ? await formatGdscript(ctx, gd, check) : []
  if (text.length > 0)
    requireSuccess(
      await run([toolBin('oxfmt'), ...(check ? ['--check'] : []), ...text], {
        cwd: ctx.ws.root,
        env: ctx.env,
        signal: ctx.signal,
        ...(ctx.job ? { log: ctx.job.log('oxfmt') } : {}),
      }),
    )
  return { files: paths.length, check, ...(overLong.length > 0 ? { overLong } : {}) }
}

define({
  name: 'format',
  description:
    "Format GDScript (wrapping own-line # and ## comments past the project's gdlint max-line-length), Markdown, JSON, YAML, TOML, CSS and TypeScript, and sort JSON keys. Run it on the files you changed before committing; check:true only reports, as the gate does, failing FORMAT_FAILED naming each script whose comments format would rewrap. Its result lists in overLong, by path and line, each script line still past that limit (a long URL, a trailing comment, code, a doc tag), which gdlint fails at the gate: reshape those by hand. It waits its turn while another job holds the checkout (1800 s by default, the length of a scenario run; wait sets it), then fails with RESOURCE_BUSY naming that job. After writing GDScript it formats again until the output settles, and fails naming the file when the formatter keeps changing it (FORMAT_UNSETTLED). It refuses, changing nothing, while a file holds git conflict markers or is unmerged (FORMAT_CONFLICTED).",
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
    "Wrap the own-line GDScript comments that run past the project's gdlint max-line-length (100 by default), which the formatter leaves alone: each long line's overflow moves onto the next, keeping the marker and indentation, a list item (## - or ## 1.) hanging under its marker, and code spans, BBCode tags and URLs whole. Code examples, codeblocks, runner and gdlint directives, doc tags (## @tutorial) and comments after code stay as they are. format already does this for the scripts it formats.",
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
    rewrapFiles(ctx.ws, input.files, { check: false, lint: lintSettings(ctx.ws.root) })
    return { files: input.files }
  },
})
