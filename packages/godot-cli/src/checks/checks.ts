import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

import { changeSet, type ChangeSource, files, git, ToolError, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { firstParty, localPath } from '../core/context.ts'
import { define } from '../core/operations.ts'
import { auditAssets } from './asset-audit.ts'
import { markdown, walk } from './markdown.ts'
import { checkLibrary, checkNames } from './names.ts'

/** The paths `source` changes that the checkout still holds. */
function changedPaths(ws: Workspace, source: ChangeSource): string[] {
  return changeSet(ws, source)
    .paths.filter((change) => change.difference !== 'deleted')
    .map((change) => change.path)
}

/**
 * The first-party files a check covers among those given, those changed (--changed: against HEAD),
 * those changed since a commit (--since: from its merge base with HEAD, as test --since takes it,
 * committed or not, and every new one), or else every file. Two of files, changed and since fail.
 */
export function selectFiles(
  ws: Workspace,
  input: Readonly<{ files?: readonly string[]; changed?: boolean; since?: string | undefined }>,
  predicate = (_file: string) => true,
): string[] {
  const named = input.files !== undefined && input.files.length > 0
  const since = input.since === undefined || input.since === '' ? undefined : input.since
  if ([named, input.changed === true, since !== undefined].filter(Boolean).length > 1)
    throw new ToolError('INVALID_ARGUMENT', 'Give files, --changed or --since, not two of them.')
  const selected = named
    ? input.files.map((p) => relative(ws.root, localPath(ws, p, true)))
    : since === undefined
      ? input.changed === true
        ? changedPaths(ws, { kind: 'uncommitted' })
        : files(ws)
      : changedPaths(ws, { kind: 'since', ref: since })
  const kept = selected
    .filter((p) => firstParty(p) && predicate(p))
    .map((path) => {
      localPath(ws, path, true)
      return path
    })
  // Files named explicitly that the check would skip are a mistake, not a pass.
  if (named && kept.length === 0)
    throw new ToolError('NO_MATCHING_FILES', 'None of the given files is one this check covers.', {
      files: selected,
    })
  return kept
}

/** The GDScript files among the paths. */
export function projectScripts(paths: readonly string[]): string[] {
  return paths.filter((path) => path.endsWith('.gd'))
}

/** The text with each HTML comment's characters dropped but its line breaks kept. */
function maskComments(text: string): string {
  const comments: { start: number; end: number }[] = []
  walk(markdown(text), (node) => {
    if (node['type'] !== 'html' || typeof node['value'] !== 'string') return
    const offset = (node['position'] as { start: { offset: number } }).start.offset
    for (const match of node['value'].matchAll(/<!--[\s\S]*?-->/gu))
      comments.push({ start: offset + match.index, end: offset + match.index + match[0].length })
  })
  let masked = text
  for (const comment of comments.toSorted((a, b) => b.start - a.start))
    masked =
      masked.slice(0, comment.start) +
      masked.slice(comment.start, comment.end).replaceAll(/[^\n]/gu, '') +
      masked.slice(comment.end)
  return masked
}

/** What is wrong with a document's relative link target, or null when it resolves. */
function targetError(ws: Workspace, path: string, target: string): string | null {
  const absolute = resolve(ws.root, dirname(path), target)
  const rel = relative(ws.root, absolute)
  if (rel === '..' || rel.startsWith('../')) return 'outside the repository'
  return existsSync(absolute) ? null : 'no such file or folder'
}

// A code span that names a repository path: no spaces, scheme (res:// aside), glob or placeholder,
// and under a top-level folder git tracks, not a hidden one (host and tool settings that come and go
// per machine); a :line suffix is dropped. A span that names a file under another folder (a
// feature's `art/x.png`) has no fixed root to check it from.
const notAPath = /[\s*?[\]{}<>%$|…]|^(?!res:\/\/)[a-z][\w+.-]*:/iu

/** The root-relative path a code span names, or null when it names none. */
function spanPath(value: string, tops: ReadonlySet<string>): string | null {
  if (notAPath.test(value)) return null
  const path = value.replace(/^res:\/\//u, '').replace(/(?::\d+)+$/u, '')
  const slash = path.indexOf('/')
  return slash > 0 && tops.has(path.slice(0, slash)) ? path : null
}

/** Whether a path exists, or, with no extension, begins the name of a file beside it. */
function pathExists(ws: Workspace, path: string): boolean {
  const full = resolve(ws.root, path)
  if (existsSync(full)) return true
  const name = basename(full)
  return (
    !name.includes('.') &&
    existsSync(dirname(full)) &&
    readdirSync(dirname(full)).some((entry) => entry.startsWith(name))
  )
}

/** Whether git ignores a path, as a file or a folder: it exists on some machines, not others. */
function ignored(ws: Workspace, path: string): boolean {
  try {
    git(ws.root, ['check-ignore', '--no-index', path, `${path.replace(/\/$/u, '')}/`])
    return true
  } catch {
    return false
  }
}

/** A code span's problem when it names a repository path that is missing and not ignored. */
function spanProblem(
  ws: Workspace,
  path: string,
  node: Readonly<Record<string, unknown>>,
  tops: ReadonlySet<string>,
): string | null {
  if (node['type'] !== 'inlineCode' || typeof node['value'] !== 'string') return null
  const target = spanPath(node['value'], tops)
  if (target === null) return null
  // A page may name a path under its own folder, as a README names its folder's files.
  const fromPage = relative(ws.root, resolve(ws.root, dirname(path), target))
  if (pathExists(ws, target) || pathExists(ws, fromPage) || ignored(ws, target)) return null
  const line = (node['position'] as { start: { line: number } } | undefined)?.start.line ?? 1
  return `${path}:${line}: \`${node['value']}\`: no such file or folder`
}

/** The top-level folders git tracks, but hidden ones, which a checked code span starts with. */
function topFolders(ws: Workspace): Set<string> {
  const tracked = ws.hasGit ? git(ws.root, ['ls-files', '-z']).split('\0') : files(ws)
  return new Set(
    tracked
      .filter((p) => p.includes('/') && !p.startsWith('.'))
      .map((p) => p.slice(0, p.indexOf('/'))),
  )
}

/** A broken link node's problem, or null for another node or a good, external or in-page link. */
function linkProblem(
  ws: Workspace,
  path: string,
  node: Readonly<Record<string, unknown>>,
): string | null {
  if (
    !['link', 'image', 'definition'].includes(String(node['type'])) ||
    typeof node['url'] !== 'string'
  )
    return null
  const url = node['url']
  if (/^(?:[a-z][\w+.-]*:|\/\/|#)/iu.test(url)) return null
  const target = decodeURIComponent((url.split('#')[0] ?? '').split('?')[0] ?? '')
  if (target === '') return null
  const error = targetError(ws, path, target)
  if (error === null) return null
  const line = (node['position'] as { start: { line: number } } | undefined)?.start.line ?? 1
  return `${path}:${line}: ${url}: ${error}`
}

function checkDocumentLinks(ws: Workspace, path: string, tops: ReadonlySet<string>): string[] {
  const text = readFileSync(localPath(ws, path, true), 'utf8')
  // A scratch page (a ticket, a worklog) records paths as they were.
  const spans = !path.startsWith('.scratch/')
  // CommonMark treats a comment at column zero as a whole HTML block, including text after
  // its closing marker. Mask only actual HTML comments, preserving offsets and code examples.
  const problems: string[] = []
  walk(markdown(maskComments(text)), (node) => {
    const problem =
      linkProblem(ws, path, node) ?? (spans ? spanProblem(ws, path, node, tops) : null)
    if (problem !== null) problems.push(problem)
  })
  return problems
}

/** Each Markdown page's relative links, and code spans naming repository paths, that are broken. */
export function checkLinks(ws: Workspace, paths: readonly string[]): string[] {
  const tops = topFolders(ws)
  return paths.flatMap((path) => checkDocumentLinks(ws, path, tops))
}

// What to do about each check's problems, for its error message.
export const advice = {
  links:
    'Fix or remove each broken link and path; an example link goes in a code span or fence, an example path in a fence or with a <placeholder>.',
  names:
    'Rename each to the rule for its place (snake_case where Godot imports, kebab-case in docs/ and the dot-folders), or move it where its line says, with assets move or the editor so its sidecars follow.',
  library:
    'Copy each file out of the asset library to where it is used, and point the reference at the copy.',
  scenarios:
    'Give each scenario a recipe with scenario register, or, when it drives nothing itself, add the helper mark on a line of its own in its header.',
  assets:
    "Give each asset a files entry in the credits file, with the fields its origin needs, fix each entry named, and set each 3D texture's .import as its line says.",
}

export function failOn(problems: readonly string[], code: string, fix: string): { checked: true } {
  if (problems.length > 0)
    throw new ToolError(code, `${problems.length} problems. ${fix}`, problems)
  return { checked: true }
}

// The file selection most checks take, described for MCP clients.
export const describedFiles = {
  files: z
    .array(z.string())
    .default([])
    .describe(
      'Files to act on, relative to the project root or absolute inside it; empty means every first-party file (or the changed ones with changed).',
    ),
  changed: z
    .boolean()
    .default(false)
    .describe(
      'With no files given, act only on the files that differ from HEAD, staged or not, and new untracked ones; false acts on every first-party file.',
    ),
}

define({
  name: 'check links',
  description:
    "Fail each relative Markdown link to a missing file or out of the checkout, and each code span naming a missing path under a top-level folder git tracks (from the root or the page's folder; a name with no extension passes when it begins a file's). It skips spans with a space, glob, placeholder (<n>, %s) or scheme but res://, under a hidden folder (.tmp/, .vscode/) or ignored by git, a path under another folder (a feature's art/x.png), and .scratch/ pages' spans, a record of past paths. Run it after moving files or editing docs.",
  schema: z.object({ files: describedFiles.files }).strict(),
  positional: ['files'],
  handler: (ctx, input) =>
    failOn(
      checkLinks(
        ctx.ws,
        selectFiles(ctx.ws, input, (p) => p.endsWith('.md')),
      ),
      'LINKS_FAILED',
      advice.links,
    ),
})
define({
  name: 'check names',
  description:
    'Fail each file name that breaks the naming rule for its place, and each Blender file outside the Blender projects folder. Run it after adding, renaming or moving files.',
  schema: z.object({}).strict(),
  handler: (ctx) => failOn(checkNames(ctx.ws), 'NAMES_FAILED', advice.names),
})
define({
  name: 'check library',
  description:
    'Fail each script, scene, resource, import file or setting that refers into the untracked asset library, at its file and line. Run it after copying an asset from the library.',
  schema: z.object({}).strict(),
  handler: (ctx) => failOn(checkLibrary(ctx.ws), 'LIBRARY_DEPENDENCY', advice.library),
})
define({
  name: 'assets audit',
  description:
    "Fail each imported asset no credits entry covers, each credits entry missing a field its origin needs or naming no file, each library file or stray SOURCE.txt in git, and each texture a model or 3D material uses whose .import still waits on 3D detection (detect_3d/compress_to=1, as a headless import leaves it), which the first editor to show it rewrites. Run it after adding or moving an asset, and after importing a model's new textures.",
  schema: z.object({}).strict(),
  handler: (ctx) => {
    const result = auditAssets(ctx.ws)
    failOn(result.problems, 'ASSETS_FAILED', advice.assets)
    return result
  },
})
define({
  name: 'assets generated',
  description:
    'List each asset a generator made, with the generator its credits entry names; use it to find the assets to regenerate or replace.',
  schema: z.object({}).strict(),
  handler: (ctx) => auditAssets(ctx.ws, true).generated,
})
