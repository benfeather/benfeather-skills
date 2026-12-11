// The editor saves project.godot as it opens and quits, rewriting the whole file in its own form:
// comments and blank lines dropped, spacing redone, a whole float written as `4096.0`. These helpers
// tell that rewrite from a real settings change, so an editor run leaves an unchanged file as it was.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

const settingsFile = 'project.godot'
// Godot writes strings with escapes inside double quotes; nothing inside one is normalised.
const stringLiteral = /("(?:[^"\\]|\\.)*")/u
const wholeFloat = /(?<![\w.])(-?\d+)\.0+(?![\w.])/gu
const sectionHeader = /^\[([^\]]+)\]$/u

/**
 * Each piece of a value's text, flagged when it is a string literal.
 * @param text - The text.
 * @returns Each piece of a value's text, flagged when it is a string literal.
 */
function pieces(text: string): { text: string; quoted: boolean }[] {
  return text.split(stringLiteral).map((piece, i) => ({ text: piece, quoted: i % 2 === 1 }))
}

/**
 * A value's text with Godot's formatting choices undone: spacing, and `.0` on a whole number.
 * @param value - The value.
 * @returns A value's text with Godot's formatting choices undone.
 */
function canonicalValue(value: string): string {
  return pieces(value)
    .map((piece) =>
      piece.quoted ? piece.text : piece.text.replaceAll(/\s+/gu, '').replaceAll(wholeFloat, '$1'),
    )
    .join('')
}

/**
 * How many brackets a line leaves open, outside its string literals.
 * @param line - The line.
 * @returns How many brackets a line leaves open, outside its string literals.
 */
function openBrackets(line: string): number {
  return pieces(line)
    .filter((piece) => !piece.quoted)
    .reduce(
      (depth, piece) =>
        depth +
        (piece.text.match(/[([{]/gu)?.length ?? 0) -
        (piece.text.match(/[)\]}]/gu)?.length ?? 0),
      0,
    )
}

/**
 * The logical lines of a settings file: a value spanning lines (an input map) joined into one.
 * @param text - The text.
 * @returns The logical lines of a settings file.
 */
function logicalLines(text: string): string[] {
  const lines: string[] = []
  let depth = 0
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (depth > 0) {
      lines[lines.length - 1] += `\n${line}`
      depth += openBrackets(line)
    } else if (line !== '' && !line.startsWith(';') && !line.startsWith('#')) {
      lines.push(line)
      depth = openBrackets(line)
    }
  }
  return lines
}

/**
 * A settings file's entries, `section/key` to canonical value, with comments and order ignored.
 * @param text - The text.
 * @returns A settings file's entries, `section/key` to canonical value, with comments and order
 *   ignored.
 */
function settings(text: string): Map<string, string> {
  const entries = new Map<string, string>()
  let section = ''
  for (const line of logicalLines(text)) {
    const at = line.indexOf('=')
    if (sectionHeader.test(line)) section = line.slice(1, -1)
    else if (at > 0)
      entries.set(`${section}/${line.slice(0, at).trimEnd()}`, canonicalValue(line.slice(at + 1)))
    else entries.set(`${section}/${line}`, '')
  }
  return entries
}

/**
 * Whether two project.godot texts hold the same settings, differing at most in Godot's form.
 * @param a - The first.
 * @param b - The second.
 * @returns Whether two project.godot texts hold the same settings, differing at most in Godot's
 *   form.
 */
export function sameSettings(a: string, b: string): boolean {
  const left = settings(a)
  const right = settings(b)
  return left.size === right.size && [...left].every(([key, value]) => right.get(key) === value)
}

/**
 * Where a checkout keeps project.godot's bytes as they were when godot-cli opened its editor.
 * @param ws - The checkout.
 * @returns Where a checkout keeps project.godot's bytes as they were when godot-cli opened its
 *   editor.
 */
const recordPath = (ws: Workspace) => join(ws.state, 'editor-project.godot')

/**
 * Records project.godot's bytes as the editor about to open finds them, so the restore undoes only
 * that editor session's rewrite. `fresh` starts a session; without it, a session's record stays (a
 * restart keeps the bytes its first start found).
 * @param ws - The checkout.
 * @param fresh - Whether fresh.
 */
export function recordSettingsForm(ws: Workspace, fresh: boolean): void {
  const record = recordPath(ws)
  if (!fresh && existsSync(record)) return
  const file = join(ws.root, settingsFile)
  if (!existsSync(file)) {
    rmSync(record, { force: true })
    return
  }
  mkdirSync(dirname(record), { recursive: true })
  copyFileSync(file, record)
}

/**
 * Puts back project.godot as the editor session found it when the editor's saves changed only its
 * form, and says whether it did; a real settings change, or a file no recorded session saw, is left
 * alone. `end` closes the session, dropping its record.
 * @param ws - The checkout.
 * @param end - How it ended.
 * @returns Whether it does.
 */
export function restoreSettingsForm(ws: Workspace, end: boolean): boolean {
  const record = recordPath(ws)
  if (!existsSync(record)) return false
  const file = join(ws.root, settingsFile)
  const found = readFileSync(record, 'utf8')
  const now = existsSync(file) ? readFileSync(file, 'utf8') : found
  const restore = now !== found && sameSettings(now, found)
  if (restore) writeFileSync(file, found)
  if (end) rmSync(record)
  return restore
}
