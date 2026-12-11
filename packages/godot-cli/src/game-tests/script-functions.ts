// The test functions a GUT test script has, as GUT collects them: those it declares and those it
// inherits from base scripts under the project, which its extends names by path or by class_name.

import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import { declaredClasses } from '../import/class-cache.ts'

// Each extends in a script, its own and its inner classes': a quoted path or a class name, whose
// first part is the class a dotted ClassName.Inner lies in.
const extendsClause =
  /^\s*(?:(?:@\w+(?:\([^)\n]*\))?\s+)*class_name\s+\w+\s+|class\s+\w+\s+)?extends\s+(?:"([^"\n]+)"|'([^'\n]+)'|([A-Za-z_]\w*))/gmu
const testFunction = /^\s*func\s+(test_\w*)\s*\(/gmu

/**
 * The `func test_…` names `source` declares, inner classes' too.
 * @param source - The source.
 * @returns The `func test_…` names `source` declares, inner classes' too.
 */
function declaredFunctions(source: string): string[] {
  return [...source.matchAll(testFunction)].map((match) => present(match[1], 'a test function'))
}

/**
 * The project path a quoted extends names from the script at `from`: a res:// path, or one relative
 * to the script's folder. Null when it lies outside the project or names a uid.
 * @param from - Where it starts.
 * @param quoted - The quoted.
 * @returns The project path a quoted extends names from the script at `from`.
 */
function extendedPath(from: string, quoted: string): string | null {
  if (quoted.startsWith('uid://')) return null
  const path = quoted.startsWith('res://')
    ? posix.normalize(quoted.slice('res://'.length))
    : posix.join(posix.dirname(from), quoted)
  return path.startsWith('../') || path === '..' ? null : path
}

/**
 * Reads the test functions of scripts under `ws`, each by its path under the checkout: its own,
 * then those of each script it extends, transitively. A base outside the project (GutTest), one
 * named by uid, a missing script or a cycle adds nothing. Each script is read once.
 *
 * @param ws - The checkout the scripts are in
 * @returns The reader: a script's path to its test functions, its own first
 */
export function scriptFunctions(ws: Workspace): (script: string) => readonly string[] {
  const known = new Map<string, readonly string[]>()
  let classes: ReadonlyMap<string, string> | undefined
  const classPath = (name: string) => (classes ??= declaredClasses(ws)).get(name) ?? null

  const bases = (script: string, source: string) =>
    [...source.matchAll(extendsClause)].flatMap(([, double, single, name]) => {
      const quoted = double ?? single
      const base =
        quoted === undefined
          ? classPath(present(name, 'a class name'))
          : extendedPath(script, quoted)
      return base === null ? [] : [base]
    })

  const functionsOf = (script: string, visiting: ReadonlySet<string>): readonly string[] => {
    const cached = known.get(script)
    if (cached !== undefined) return cached
    const full = join(ws.root, script)
    if (visiting.has(script) || !script.endsWith('.gd') || !existsSync(full)) return []
    const source = readFileSync(full, 'utf8')
    const inner = new Set([...visiting, script])
    const all = [
      ...new Set([
        ...declaredFunctions(source),
        ...bases(script, source).flatMap((base) => functionsOf(base, inner)),
      ]),
    ]
    known.set(script, all)
    return all
  }

  return (script) => functionsOf(script, new Set())
}
