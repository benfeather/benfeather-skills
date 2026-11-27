// What a GDScript reaches through its preloads: the project files it preloads, and theirs in turn
// for each preloaded script, so a change anywhere in that closure counts as a change to the script.
// When a preload's path doesn't fold, every path each reached script names counts, so none is missed.
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

import type { Workspace } from 'dev-runtime'

import type { UidPaths } from '../text-route/uid-cache.ts'
import { preloadTargets } from './gdscript-preloads.ts'
import { projectUids } from './project-uids.ts'

/**
 * The res:// path a preload names: a res:// path as it stands, a uid:// one through the project's
 * UIDs, and a bare one from the preloading script's folder; null for anything outside the project.
 */
function resolvePreload(from: string, target: string, uids: UidPaths) {
  if (target.startsWith('uid://')) return uids(target) ?? null
  if (/^[a-z]+:\/\//u.test(target)) return target.startsWith('res://') ? target : null
  const path = posix.normalize(posix.join(dirname(from.slice('res://'.length)), target))
  return path.startsWith('../') ? null : `res://${path}`
}

/** Whether a res:// path is a file the checkout holds. */
const inCheckout = (ws: Workspace, path: string): boolean =>
  statSync(join(ws.root, path.slice('res://'.length)), { throwIfNoEntry: false })?.isFile() === true

/** The project files one script's paths resolve to, from the script at a res:// path. */
function filesOf(ws: Workspace, from: string, paths: readonly string[], uids: UidPaths): string[] {
  return paths
    .map((target) => resolvePreload(from, target, uids))
    .filter((path): path is string => path !== null && inCheckout(ws, path))
}

/**
 * The project files a script reaches, each once: through each script's preloads, or with `widened`
 * through every path each script names; and whether every reached script's preloads folded.
 */
function reach(ws: Workspace, script: string, widened: boolean) {
  const uids = projectUids(ws)
  const reached = new Set([script])
  const pending = [script]
  let folded = true
  for (let from = pending.pop(); from !== undefined; from = pending.pop()) {
    const found = preloadTargets(readFileSync(join(ws.root, from.slice('res://'.length)), 'utf8'))
    folded &&= found.folded
    const paths = widened ? [...found.preloads, ...found.named] : found.preloads
    for (const path of filesOf(ws, from, paths, uids).filter((p) => !reached.has(p))) {
      reached.add(path)
      if (path.endsWith('.gd')) pending.push(path)
    }
  }
  reached.delete(script)
  return { reached, folded }
}

/**
 * The project files a script preloads, directly or through the scripts it preloads, each once, in
 * sorted order; the script itself and files the checkout lacks are left out. When a reached
 * script's preload path doesn't fold, every path each reached script names counts too.
 *
 * The script must exist in the checkout.
 *
 * @param ws - The checkout holding the script.
 * @param script - The script, as a res:// path.
 * @returns The res:// path of each file reached.
 */
export function preloadClosure(ws: Workspace, script: string): string[] {
  const narrow = reach(ws, script, false)
  const { reached } = narrow.folded ? narrow : reach(ws, script, true)
  return [...reached].toSorted()
}
