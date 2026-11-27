import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ImportMessage } from './log.ts'

type Scan = { readonly quoted: boolean; readonly depth: number }

const top: Scan = { quoted: false, depth: 0 }
// A string (closed or running past the line's end), a comment, or a bracket.
const tokens = /"(?:[^"\\]|\\.)*(?:"|$)|[;#].*$|[[{(\]})]/gu
const closesString = /^(?:[^"\\]|\\.)*"/u
const closedString = /^"(?:[^"\\]|\\.)*"$/u

/** A project.godot scan's state after one more line: its strings, brackets and trailing comment. */
function scanLine(line: string, from: Scan): Scan {
  const close = from.quoted ? closesString.exec(line) : null
  if (from.quoted && close === null) return from
  let quoted = false
  let depth = from.depth
  for (const [token] of line.slice(close?.[0].length ?? 0).matchAll(tokens)) {
    if (token.startsWith('"')) quoted = !closedString.test(token)
    else if (!token.startsWith(';') && !token.startsWith('#'))
      depth += '[{('.includes(token) ? 1 : -1
  }
  return { quoted, depth }
}

/** Whether a scan stands between settings, outside any value. */
const between = (scan: Scan): boolean => !scan.quoted && scan.depth === 0

/** The section a line heads, when it is a header outside any value. */
const sectionOf = (line: string, scan: Scan): string | undefined =>
  between(scan) ? /^\s*\[([^\]]*)\]/u.exec(line)?.[1]?.trim() : undefined

/**
 * Rewrites a private project's project.godot without its [autoload] section, so a Godot run there
 * starts none of the game's autoloads, and returns the autoloads' names. A section header counts
 * only outside a value: not inside a multiline string or bracket, however it is indented.
 */
export function dropAutoloads(project: string): readonly string[] {
  const path = join(project, 'project.godot')
  const lines = readFileSync(path, 'utf8').split('\n')
  const kept: string[] = []
  const names: string[] = []
  let scan = top
  let section = ''
  for (const line of lines) {
    const header = sectionOf(line, scan)
    const key = header === undefined && between(scan)
    section = header ?? section
    if (header === undefined) scan = scanLine(line, scan)
    if (section !== 'autoload') kept.push(line)
    else if (key) names.push(...(/^\s*([A-Za-z_]\w*)\s*=/u.exec(line)?.slice(1) ?? []))
  }
  if (kept.length !== lines.length) writeFileSync(path, kept.join('\n'))
  return names
}

/** An autoload that a script's parse or compile error reports undeclared, as one naming it raises. */
export function namedAutoload(
  errors: readonly ImportMessage[],
  autoloads: readonly string[],
): string | undefined {
  return autoloads.find((name) =>
    errors.some(({ line }) =>
      new RegExp(
        `(?:Parse|Compile) Error: Identifier (?:"${name}" not declared in the current scope|not found: ${name}\\b)`,
        'u',
      ).test(line),
    ),
  )
}
