// What a GDScript reaches through its preloads: the project files it preloads, and theirs in turn
// for each preloaded script, so a change anywhere in that closure counts as a change to the script.
import { existsSync, readFileSync } from 'node:fs'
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

/** The project files the script at a res:// path preloads itself, which the checkout holds. */
function preloadsOf(ws: Workspace, from: string, uids: UidPaths): string[] {
  return preloadTargets(readFileSync(join(ws.root, from.slice('res://'.length)), 'utf8'))
    .map((target) => resolvePreload(from, target, uids))
    .filter((path): path is string => path !== null)
    .filter((path) => existsSync(join(ws.root, path.slice('res://'.length))))
}

/**
 * The project files a script preloads, directly or through the scripts it preloads, each once, in
 * sorted order; the script itself and files the checkout lacks are left out.
 *
 * The script must exist in the checkout.
 *
 * @param ws - The checkout holding the script.
 * @param script - The script, as a res:// path.
 * @returns The res:// path of each file reached.
 */
export function preloadClosure(ws: Workspace, script: string): string[] {
  const uids = projectUids(ws)
  const reached = new Set([script])
  const pending = [script]
  for (let from = pending.pop(); from !== undefined; from = pending.pop())
    for (const path of preloadsOf(ws, from, uids).filter((p) => !reached.has(p))) {
      reached.add(path)
      if (path.endsWith('.gd')) pending.push(path)
    }
  reached.delete(script)
  return [...reached].toSorted()
}
