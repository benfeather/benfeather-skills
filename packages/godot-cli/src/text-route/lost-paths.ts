import { tscnHeaders } from '../tscn/headers.ts'
import { nodePath } from '../tscn/node-path.ts'
import { addedNodes } from './added-nodes.ts'
import { dependency } from './dependency.ts'
import { instanceHolding } from './instance-holding.ts'
import { resourceFile } from './resource-file.ts'
import type { SceneLookup } from './scene-lookup.ts'

/** The paths a new scene lacks, and those it can't be read deep enough to tell. */
export type LostPaths = {
  readonly lost: readonly string[]
  readonly unknownPaths: readonly string[]
}

type Presence = 'present' | 'absent' | 'unknown'

function presence(
  file: string,
  path: string,
  lookup: Pick<SceneLookup, 'read' | 'resolve'>,
  seen: Set<string>,
): Presence {
  const key = JSON.stringify([file, path])
  const text = lookup.read(file)
  if (text === null || seen.has(key)) return 'unknown'
  seen.add(key)
  const all = tscnHeaders(text)
  if (path === '.' || addedNodes(all).some((tag) => nodePath(tag) === path)) return 'present'
  const instance = instanceHolding(all, path)
  if (instance === undefined) return 'absent'
  const nested = resourceFile(lookup, file, dependency(all, instance))
  if (nested === null) return 'unknown'
  const base = nodePath(instance)
  return presence(nested, base === '.' ? path : path.slice(base.length + 1), lookup, seen)
}

/**
 * Which of the paths the scene at `file` lacks, following the scenes it instances and inherits. A
 * path behind a scene that isn't a readable .tscn is unknown.
 */
export function lostPaths(
  file: string,
  paths: readonly string[],
  lookup: Pick<SceneLookup, 'read' | 'resolve'>,
): LostPaths {
  const states = paths.map((path) => [path, presence(file, path, lookup, new Set())] as const)
  const having = (state: Presence) => states.flatMap(([path, s]) => (s === state ? [path] : []))
  return { lost: having('absent'), unknownPaths: having('unknown') }
}
