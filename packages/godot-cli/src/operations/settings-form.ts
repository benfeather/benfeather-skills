// The editor saves project.godot as it opens and quits, rewriting the whole file in its own form:
// comments and blank lines dropped, spacing redone, a whole float written as `4096.0`. These helpers
// tell that rewrite from a real settings change, so an editor run leaves an unchanged file as it was.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'

const settingsFile = 'project.godot'
// Godot writes strings with escapes inside double quotes; nothing inside one is normalised.
const stringLiteral = /("(?:[^"\\]|\\.)*")/u
const wholeFloat = /(?<![\w.])(-?\d+)\.0+(?![\w.])/gu
const sectionHeader = /^\[([^\]]+)\]$/u
const assignment = /^([^=]+?)\s*=(.*)$/su

/** Each piece of a value's text, flagged when it is a string literal. */
function pieces(text: string): { text: string; quoted: boolean }[] {
  return text.split(stringLiteral).map((piece, i) => ({ text: piece, quoted: i % 2 === 1 }))
}

/** A value's text with Godot's formatting choices undone: spacing, and `.0` on a whole number. */
function canonicalValue(value: string): string {
  return pieces(value)
    .map((piece) =>
      piece.quoted ? piece.text : piece.text.replaceAll(/\s+/gu, '').replaceAll(wholeFloat, '$1'),
    )
    .join('')
}

/** How many brackets a line leaves open, outside its string literals. */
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

/** The logical lines of a settings file: a value spanning lines (an input map) joined into one. */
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

/** A settings file's entries, `section/key` to canonical value, with comments and order ignored. */
function settings(text: string): Map<string, string> {
  const entries = new Map<string, string>()
  let section = ''
  for (const line of logicalLines(text)) {
    const header = sectionHeader.exec(line)
    const entry = assignment.exec(line)
    if (header) section = header[1] ?? ''
    else if (entry) entries.set(`${section}/${entry[1] ?? ''}`, canonicalValue(entry[2] ?? ''))
    else entries.set(`${section}/${line}`, '')
  }
  return entries
}

/** Whether two project.godot texts hold the same settings, differing at most in Godot's form. */
export function sameSettings(a: string, b: string): boolean {
  const left = settings(a)
  const right = settings(b)
  return left.size === right.size && [...left].every(([key, value]) => right.get(key) === value)
}

/**
 * Puts back the checkout's indexed project.godot when the editor's save changed only its form, and
 * says whether it did; a real settings change, or a file git doesn't track, is left alone.
 */
export function restoreSettingsForm(root: string): boolean {
  if (git(root, ['ls-files', '--', settingsFile]) === '') return false
  if (git(root, ['diff', '--name-only', '--', settingsFile]) === '') return false
  const indexed = git(root, ['show', `:${settingsFile}`])
  if (!sameSettings(readFileSync(join(root, settingsFile), 'utf8'), indexed)) return false
  git(root, ['checkout-index', '--force', '--', settingsFile])
  return true
}
