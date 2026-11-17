import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { config } from '../core/config.ts'
import { ToolError, type Workspace } from '../core/context.ts'

// A game that times its gameplay by its own clock, advanced by each frame's delta, plays the same
// at any pace: a scenario can step its copies with --fixed-fps (its recipe's fixedFps). A script that reads
// the wall clock (Time.get_ticks_msec() and its kin) or sleeps (OS.delay_msec()) runs ahead of, or
// behind, that clock. policies.wallClock names the folders where every such read must say why real
// time is the point, with a comment holding "Real time:" on its line or earlier in its function
// (the function's doc comment included).

const reads =
  /\b(?:Time\.get_ticks_(?:msec|usec)|Time\.get_unix_time_from_system|OS\.delay_(?:msec|usec))\s*\(/u
const marker = /#.*\bReal time:/u
const declaration = /^(?:static\s+)?func\s/u

/** Whether the path lies under the folders, an entry starting with ! leaving its own out. */
export function inFolders(path: string, folders: readonly string[]): boolean {
  const under = (folder: string) =>
    path === folder || path.startsWith(`${folder.replace(/\/$/u, '')}/`)
  return (
    folders.some((folder) => !folder.startsWith('!') && under(folder)) &&
    !folders.some((folder) => folder.startsWith('!') && under(folder.slice(1)))
  )
}

/**
 * Where a scan stands: the indentation of the function its line is in, or -1 outside one; whether
 * that function's doc comment or its body so far holds the mark; and whether the doc comment
 * gathering above the next declaration does.
 */
interface Scope {
  functionIndent: number
  isFunctionMarked: boolean
  isDocMarked: boolean
}

/** The scope after a comment line at indent. */
function afterComment(scope: Readonly<Scope>, text: string, indent: number): Scope {
  const isMarked = marker.test(text)
  return scope.functionIndent >= 0 && indent > scope.functionIndent
    ? { ...scope, isFunctionMarked: scope.isFunctionMarked || isMarked }
    : { ...scope, isDocMarked: scope.isDocMarked || isMarked }
}

/** The scope after a code line at indent: a declaration opens a function, an outdent closes it. */
function afterCode(scope: Readonly<Scope>, text: string, indent: number): Scope {
  if (declaration.test(text))
    return { functionIndent: indent, isFunctionMarked: scope.isDocMarked, isDocMarked: false }
  // A signature's closing line, `) -> void:`, carries on its function.
  const closes = scope.functionIndent >= 0 && indent <= scope.functionIndent
  return closes && !text.startsWith(')')
    ? { functionIndent: -1, isFunctionMarked: false, isDocMarked: false }
    : scope
}

/** Whether a code line reads the wall clock before any comment it ends with. */
function readsWallClock(text: string): boolean {
  const read = reads.exec(text)
  const comment = text.indexOf('#')
  return read !== null && (comment < 0 || comment > read.index)
}

/** Each line of a GDScript source that reads the wall clock with no "Real time:" mark, by number. */
export function unmarkedReads(source: string): number[] {
  const unmarked: number[] = []
  let scope: Scope = { functionIndent: -1, isFunctionMarked: false, isDocMarked: false }
  for (const [index, line] of source.split('\n').entries()) {
    const text = line.trimStart()
    const indent = line.length - text.length
    if (text.startsWith('#')) scope = afterComment(scope, text, indent)
    else if (text !== '') {
      scope = afterCode(scope, text, indent)
      if (readsWallClock(text) && !scope.isFunctionMarked && !marker.test(text))
        unmarked.push(index + 1)
    }
  }
  return unmarked
}

/**
 * Fails each of the scripts under policies.wallClock that reads the wall clock where no "Real
 * time:" comment says why.
 */
export function assertGameClock(ws: Workspace, paths: readonly string[]): void {
  const folders = config(ws).policies.wallClock ?? []
  if (folders.length === 0) return
  const problems = paths
    .filter((path) => path.endsWith('.gd') && inFolders(path, folders))
    .flatMap((path) =>
      unmarkedReads(readFileSync(join(ws.root, path), 'utf8')).map(
        (line) => `${path}:${line}: reads the wall clock`,
      ),
    )
  if (problems.length > 0)
    throw new ToolError(
      'WALL_CLOCK_READS',
      `${problems.length} wall-clock reads. Time gameplay, and a test's waits, by the game's clock (GameClock.get_ticks_msec(), and TestClock.wait() in a test), which a stepped test plays faster than real time; where real time is the point (a network round trip, voice latency, a measured cost), say why with a "# Real time: <why>" comment on the line or earlier in its function.`,
      problems,
    )
}
