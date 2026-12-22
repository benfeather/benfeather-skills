import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from '@benfeather-skills/engine-runtime'

import { importedIn, inCheckout } from '../change/place.ts'
import { firstParty } from '../core/context.ts'
import { present } from '../core/narrow.ts'

/** Where Godot keeps the global `class_name` registry it builds on import. */
/** Where Godot keeps a project's class cache, from its root. */
export const classCachePath = '.godot/global_script_class_cache.cfg'

export interface ClassDrift {
  /** Declared in a script but absent from the cache, or cached under another path. */
  readonly missing: readonly {
    readonly name: string
    readonly path: string
    readonly cached: string | null
  }[]
  /** Cached for a first-party path that no longer declares it. */
  readonly removed: readonly { readonly name: string; readonly path: string }[]
}

/** A script's `class_name` declaration, after any annotations; the name is its first group. */
export const classDeclaration = /^(?:@\w+(?:\([^)\n]*\))?\s+)*class_name\s+([A-Za-z_]\w*)/mu
const entry = /"class":\s*&?"([^"]+)"[\s\S]*?"path":\s*"res:\/\/([^"]+)"/gu

/**
 * Every first-party script Godot imports that declares a `class_name`, by class.
 * @param ws - The checkout.
 * @param paths - The checkout's files, when the caller has already listed them.
 * @returns Every first-party script Godot imports that declares a `class_name`, by class.
 */
export function declaredClasses(
  ws: Workspace,
  paths: readonly string[] = files(ws),
): Map<string, string> {
  const holds = inCheckout(ws)
  const memo = new Map<string, boolean>()
  const declared = new Map<string, string>()
  for (const path of paths) {
    if (!path.endsWith('.gd') || !firstParty(path) || !importedIn(holds, path, memo)) continue
    const name = classDeclaration.exec(readFileSync(join(ws.root, path), 'utf8'))?.[1]
    if (name !== undefined) declared.set(name, path)
  }
  return declared
}

/**
 * The classes the import cache registers, by class; null when there is no cache yet.
 * @param ws - The checkout.
 * @returns The classes the import cache registers, by class.
 */
function cachedClasses(ws: Workspace): Map<string, string> | null {
  const path = join(ws.root, classCachePath)
  if (!existsSync(path)) return null
  const cached = new Map<string, string>()
  for (const match of readFileSync(path, 'utf8').matchAll(entry))
    cached.set(present(match[1], 'a class'), present(match[2], 'its parent'))
  return cached
}

/**
 * Compares first-party `class_name` declarations with the import cache by a text scan, without
 * starting the engine. Returns null when the cache is current.
 * @param ws - The checkout.
 * @param paths - The checkout's files, when the caller has already listed them.
 * @returns The class drift, or none.
 */
export function classCacheDrift(ws: Workspace, paths?: readonly string[]): ClassDrift | null {
  const declared = declaredClasses(ws, paths)
  const cached = cachedClasses(ws) ?? new Map<string, string>()
  const missing = [...declared]
    .filter(([name, path]) => cached.get(name) !== path)
    .map(([name, path]) => ({ name, path, cached: cached.get(name) ?? null }))
  const removed = [...cached]
    .filter(([name, path]) => firstParty(path) && !declared.has(name))
    .map(([name, path]) => ({ name, path }))
  return missing.length > 0 || removed.length > 0 ? { missing, removed } : null
}

/**
 * Whether the drift is only classes whose scripts are gone. An open editor's rescan keeps such
 * classes in its cache (it drops them only when it restarts), so a refresh that leaves them is
 * followed by a restart.
 * @param drift - The drift.
 * @returns Whether the drift is only classes whose scripts are gone.
 */
export function onlyRemoved(drift: ClassDrift): boolean {
  return drift.missing.length === 0 && drift.removed.length > 0
}

/**
 * The names in `list`, joined with commas.
 * @param list - The list.
 * @returns The names in `list`, joined with commas.
 */
const names = (list: readonly { readonly name: string }[]): string =>
  list.map((d) => d.name).join(', ')

/**
 * What a stale cache gets wrong, by direction, for messages: it "still lists deleted A, B" (their
 * scripts are gone), "lists C at its old path" (moved), "lacks D" (new), joined with "and".
 * @param drift - The drift.
 * @returns What a stale cache gets wrong, by direction, for messages.
 */
export function describeDrift(drift: ClassDrift): string {
  const moved = drift.missing.filter((d) => d.cached !== null)
  const lacking = drift.missing.filter((d) => d.cached === null)
  return [
    drift.removed.length > 0 ? `still lists deleted ${names(drift.removed)}` : '',
    moved.length > 0
      ? `lists ${names(moved)} at ${moved.length === 1 ? 'its' : 'their'} old path`
      : '',
    lacking.length > 0 ? `lacks ${names(lacking)}` : '',
  ]
    .filter(Boolean)
    .join(' and ')
}

/**
 * The class names a drift report names, for messages.
 * @param drift - The drift.
 * @returns The class names a drift report names, for messages.
 */
export function driftNames(drift: ClassDrift): string[] {
  return [...new Set([...drift.missing, ...drift.removed].map((d) => d.name))].toSorted()
}
