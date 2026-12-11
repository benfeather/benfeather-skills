import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

import { files, git, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'
import GithubSlugger from 'github-slugger'
import type { Nodes } from 'mdast'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { markdown, walk } from './markdown.ts'

/** The position the parser gives every node it reads from the text. */
const positioned = z.object({
  position: z.object({ start: z.object({ line: z.number(), offset: z.number() }) }),
})

/**
 * Where a parsed node starts in its text.
 * @param node - The node.
 * @returns Where a parsed node starts in its text.
 */
function start(node: unknown): Readonly<{ line: number; offset: number }> {
  return positioned.parse(node).position.start
}

/**
 * The text with each HTML comment's characters dropped but its line breaks kept.
 * @param text - The text.
 * @returns The text with each HTML comment's characters dropped but its line breaks kept.
 */
function maskComments(text: string): string {
  const comments: { start: number; end: number }[] = []
  walk(markdown(text), (node) => {
    if (node.type !== 'html') return
    const { offset } = start(node)
    for (const match of node.value.matchAll(/<!--[\s\S]*?-->/gu))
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

/**
 * Markdown heading IDs for one file, reused by all links to that file.
 * @param file - The file.
 * @returns What it gives.
 */
function headings(file: string): Set<string> {
  const ids = new Set<string>()
  const slugger = new GithubSlugger()
  walk(markdown(maskComments(readFileSync(file, 'utf8'))), (node) => {
    if (node.type !== 'heading') return
    let content = ''
    walk(node, (child) => {
      if (child.type === 'text' || child.type === 'inlineCode') content += child.value
    })
    ids.add(slugger.slug(content))
  })
  return ids
}

/**
 * Looks up a document link without following it outside the checkout.
 * @param ws - The checkout.
 * @param path - The path.
 * @param target - The target.
 * @returns What it gives.
 */
function resolveLink(
  ws: Workspace,
  path: string,
  target: string,
): { file: string } | { error: string } {
  try {
    return {
      file: localPath(ws, target === '' ? path : resolve(ws.root, dirname(path), target), true),
    }
  } catch (error) {
    // localPath refuses a path outside the checkout or, as here it must exist, a missing one.
    const outside = error instanceof ToolError && error.code === 'PATH_OUTSIDE_WORKSPACE'
    return { error: outside ? 'outside the repository' : 'no such file or folder' }
  }
}

/**
 * Decodes a Markdown destination's path and heading, dropping its query.
 * @param url - The URL.
 * @returns What it gives.
 */
function linkDestination(url: string): { target: string; fragment: string } {
  const parts = present(/^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/su.exec(url), 'a destination')
  return {
    target: decodeURIComponent(present(parts[1], 'a path')),
    fragment: decodeURIComponent(parts[2] ?? ''),
  }
}

/**
 * Validate a relative link and memoize Markdown targets' heading IDs across the check.
 * @param ws - The checkout.
 * @returns What it gives.
 */
function linkTargets(ws: Workspace): (path: string, url: string) => string | null {
  const cache = new Map<string, Set<string>>()
  return (path, url) => {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/iu.test(url)) return null
    let destination: ReturnType<typeof linkDestination>
    try {
      destination = linkDestination(url)
    } catch {
      return 'invalid URL encoding'
    }
    const { target, fragment } = destination
    const resolved = resolveLink(ws, path, target)
    if ('error' in resolved) return resolved.error
    const { file } = resolved
    if (fragment === '' || !/\.md$/iu.test(file) || !statSync(file).isFile()) return null
    const ids = cache.get(file) ?? headings(file)
    cache.set(file, ids)
    return ids.has(fragment) ? null : 'no such heading'
  }
}

// A code span that names a repository path: no spaces, scheme (res:// aside), glob or placeholder,
// and under a top-level folder git tracks, not a hidden one (host and tool settings that come and go
// per machine); a :line suffix is dropped. A span that names a file under another folder (a
// feature's `art/x.png`) has no fixed root to check it from.
const notAPath = /[\s*?[\]{}<>%$|…]|^(?!res:\/\/)[a-z][\w+.-]*:/iu

/**
 * The root-relative path a code span names, or null when it names none.
 * @param value - The value.
 * @param tops - The tops.
 * @returns The root-relative path a code span names, or null when it names none.
 */
function spanPath(value: string, tops: ReadonlySet<string>): string | null {
  if (notAPath.test(value)) return null
  const path = value.replace(/^res:\/\//u, '').replace(/(?::\d+)+(?:-\d+)?$/u, '')
  const slash = path.indexOf('/')
  return slash > 0 && tops.has(path.slice(0, slash)) ? path : null
}

/**
 * Whether a path exists, or, with no extension, begins the name of a file beside it.
 * @param ws - The checkout.
 * @param path - The path.
 * @returns Whether a path exists, or, with no extension, begins the name of a file beside it.
 */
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

/**
 * Whether git ignores a path, as a file or a folder: it exists on some machines, not others.
 * @param ws - The checkout.
 * @param path - The path.
 * @returns Whether git ignores a path, as a file or a folder.
 */
function ignored(ws: Workspace, path: string): boolean {
  try {
    git(ws.root, ['check-ignore', '--no-index', path, `${path.replace(/\/$/u, '')}/`])
    return true
  } catch {
    return false
  }
}

/**
 * A code span's problem when it names a repository path that is missing and not ignored.
 * @param ws - The checkout.
 * @param path - The path.
 * @param node - The node.
 * @param tops - The tops.
 * @returns A code span's problem when it names a repository path that is missing and not ignored.
 */
function spanProblem(
  ws: Workspace,
  path: string,
  node: Nodes,
  tops: ReadonlySet<string>,
): string | null {
  if (node.type !== 'inlineCode') return null
  const target = spanPath(node.value, tops)
  if (target === null) return null
  // A page may name a path under its own folder, as a README names its folder's files.
  const fromPage = relative(ws.root, resolve(ws.root, dirname(path), target))
  if (pathExists(ws, target) || pathExists(ws, fromPage) || ignored(ws, target)) return null
  const { line } = start(node)
  return `${path}:${line}: \`${node.value}\`: no such file or folder`
}

/**
 * The top-level folders git tracks, but hidden ones, which a checked code span starts with.
 * @param ws - The checkout.
 * @returns The top-level folders git tracks, but hidden ones, which a checked code span starts
 *   with.
 */
function topFolders(ws: Workspace): Set<string> {
  const tracked = ws.gitRoot === null ? files(ws) : git(ws.root, ['ls-files', '-z']).split('\0')
  return new Set(
    tracked
      .filter((p) => p.includes('/') && !p.startsWith('.'))
      .map((p) => p.slice(0, p.indexOf('/'))),
  )
}

/**
 * A broken link node's problem, or null for another node or a valid link.
 * @param targetError - The target error.
 * @param path - The path.
 * @param node - The node.
 * @returns A broken link node's problem, or null for another node or a valid link.
 */
function linkProblem(
  targetError: ReturnType<typeof linkTargets>,
  path: string,
  node: Nodes,
): string | null {
  if (node.type !== 'link' && node.type !== 'image' && node.type !== 'definition') return null
  const url = node.url
  const error = targetError(path, url)
  if (error === null) return null
  const { line } = start(node)
  return `${path}:${line}: ${url}: ${error}`
}

function checkDocumentLinks(
  ws: Workspace,
  path: string,
  tops: ReadonlySet<string>,
  targetError: ReturnType<typeof linkTargets>,
): string[] {
  const text = readFileSync(localPath(ws, path, true), 'utf8')
  // A scratch page (a ticket, a worklog) records paths as they were.
  const spans = !path.startsWith('.scratch/')
  // CommonMark treats a comment at column zero as a whole HTML block, including text after
  // its closing marker. Mask only actual HTML comments, preserving offsets and code examples.
  const problems: string[] = []
  walk(markdown(maskComments(text)), (node) => {
    const problem =
      linkProblem(targetError, path, node) ?? (spans ? spanProblem(ws, path, node, tops) : null)
    if (problem !== null) problems.push(problem)
  })
  return problems
}

/**
 * Each Markdown page's relative links, and code spans naming repository paths, that are broken.
 * @param ws - The checkout.
 * @param paths - The paths.
 * @returns Each Markdown page's relative links, and code spans naming repository paths, that are
 *   broken.
 */
export function checkLinks(ws: Workspace, paths: readonly string[]): string[] {
  const tops = topFolders(ws)
  const targetError = linkTargets(ws)
  return paths.flatMap((path) => checkDocumentLinks(ws, path, tops, targetError))
}
