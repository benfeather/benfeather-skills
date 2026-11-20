// How the text route finds scenes on disk: res:// and relative paths and uid:// references, resolved
// inside the checkout, and the files read as text scenes or recognised as imported ones.

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { ToolError, type Workspace } from 'dev-runtime'

import { localPath } from '../core/context.ts'
import { sceneUid } from './scene-uid.ts'
import { uidCache } from './uid-cache.ts'

/** Finds and reads the checkout's scenes, each named by its real path on disk. */
export type SceneLookup = {
  /** The file a resource path names from the file `from`, or null when it lies outside. */
  readonly resolve: (from: string, path: string, uid?: string) => string | null
  /** A text scene's (.tscn) contents, or null for any other or a missing file. */
  readonly read: (path: string) => string | null
  /** A text resource's (.tscn or .tres) contents, or null for any other or a missing file. */
  readonly readResource: (path: string) => string | null
  /** Whether the file exists. */
  readonly exists: (path: string) => boolean
  /** Whether the file exists and Godot imports it as a scene (a glb, gltf, fbx, blend, ...). */
  readonly imported: (path: string) => boolean
  /** The uid:// to reference the scene by, or null when its uid is absent or another file's. */
  readonly uid: (path: string) => string | null
}

const readIfPresent = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null)

const importer = (path: string) =>
  /^importer="([^"]*)"/mu.exec(readIfPresent(path + '.import') ?? '')?.[1]

/** The lookup for a checkout, reading its UID cache once. */
export function sceneLookup(ws: Workspace): SceneLookup {
  const registered = uidCache(ws.root)
  const resolveIn = (from: string, path: string, uid?: string): string | null => {
    const resolved = registered(uid) ?? registered(path) ?? path
    if (resolved === '' || (resolved.includes('://') && !resolved.startsWith('res://'))) return null
    const file = resolved.startsWith('res://') ? resolved : resolve(dirname(from), resolved)
    try {
      const local = localPath(ws, file)
      return existsSync(local) ? realpathSync(local) : local
    } catch (error) {
      if (error instanceof ToolError && error.code === 'PATH_OUTSIDE_WORKSPACE') return null
      throw error
    }
  }
  const read = (path: string) => (path.endsWith('.tscn') ? readIfPresent(path) : null)
  return Object.freeze({
    resolve: resolveIn,
    read,
    readResource: (path: string) => (/\.(?:tscn|tres)$/u.test(path) ? readIfPresent(path) : null),
    exists: existsSync,
    imported: (path: string) => existsSync(path) && importer(path) === 'scene',
    uid: (path: string) => {
      const declared = sceneUid(read(path), readIfPresent(path + '.import'))
      const owner = registered(declared ?? undefined)
      return owner === undefined || resolveIn(path, owner) === path ? declared : null
    },
  })
}
