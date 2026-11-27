// The res:// path a uid:// names: Godot's UID cache first, then, for a UID it lacks (no cache yet,
// or a file it hasn't indexed), the UIDs the checkout's files declare themselves.
import { closeSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'

import { uidCache, type UidPaths } from '../text-route/uid-cache.ts'

// A text resource's or scene's header line, where Godot writes its embedded UID.
const headerBytes = 1024
const headerUid = /^\[gd_(?:resource|scene)\b[^\]\n]*\buid="(uid:\/\/[a-z0-9]+)"/u
// An imported source's UID, in its .import file's [remap] section.
const importerUid = /^uid="(uid:\/\/[a-z0-9]+)"/mu

/** The first bytes of a file, enough for its header line. */
function head(path: string): string {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(headerBytes)
    return buffer.toString('utf8', 0, readSync(fd, buffer, 0, headerBytes, 0))
  } finally {
    closeSync(fd)
  }
}

/** The UID a checkout file declares for a res:// path, with that path; null for none. */
function declared(root: string, path: string): readonly [string, string] | null {
  const full = join(root, path)
  if (path.endsWith('.uid')) return [readFileSync(full, 'utf8').trim(), path.slice(0, -4)]
  if (path.endsWith('.import')) {
    const uid = importerUid.exec(readFileSync(full, 'utf8'))?.[1]
    return uid === undefined ? null : [uid, path.slice(0, -'.import'.length)]
  }
  if (!path.endsWith('.tres') && !path.endsWith('.tscn')) return null
  const uid = headerUid.exec(head(full))?.[1]
  return uid === undefined ? null : [uid, path]
}

/**
 * Each uid:// mapped to its res:// path, from Godot's UID cache, then from the UIDs the checkout's
 * files declare: .uid sidecars (scripts, shaders), the headers of .tres and .tscn files, and the
 * .import files of imported sources. The checkout is read only on the cache's first miss.
 *
 * @param ws - The checkout whose UIDs to read.
 * @returns The lookup; undefined for a UID nothing declares.
 */
export function projectUids(ws: Workspace): UidPaths {
  const cached = uidCache(ws.root)
  let scanned: Map<string, string> | undefined
  const scan = () => {
    const uids = new Map<string, string>()
    for (const path of files(ws)) {
      const found = declared(ws.root, path)
      if (found !== null) uids.set(found[0], `res://${found[1]}`)
    }
    return uids
  }
  return (uid) => (uid === undefined ? undefined : (cached(uid) ?? (scanned ??= scan()).get(uid)))
}
