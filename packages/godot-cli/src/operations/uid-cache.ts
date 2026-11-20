// Godot's UID cache, .godot/uid_cache.bin: the res:// path each uid:// is registered to.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The res:// path a uid:// text is registered to, or undefined when it has none. */
export type UidPaths = (uid: string | undefined) => string | undefined

// The file stores a little-endian entry count and (ID, path length, UTF-8 path) triples.
function entries(bytes: Buffer): ReadonlyMap<bigint, string> {
  const cache = new Map<bigint, string>()
  if (bytes.length < 4) return cache
  let offset = 4
  const count = bytes.readUInt32LE(0)
  for (let i = 0; i < count && offset + 12 <= bytes.length; i++) {
    const id = bytes.readBigUInt64LE(offset)
    const end = offset + 12 + bytes.readUInt32LE(offset + 8)
    if (end > bytes.length) break
    cache.set(id, bytes.toString('utf8', offset + 12, end))
    offset = end
  }
  return cache
}

function uidNumber(uid: string): bigint | undefined {
  if (!/^uid:\/\/[a-z0-9]+$/u.test(uid)) return undefined
  let id = 0n
  // Godot uses base 34 for compatibility, even though it accepts all lowercase letters and digits.
  for (const char of uid.slice(6)) {
    const code = char.codePointAt(0) ?? 0
    id = id * 34n + BigInt(code >= 97 ? code - 97 : code - 48 + 25)
  }
  return BigInt.asUintN(63, id)
}

/** The project's UID cache as read now; empty when the project has none yet. */
export function uidCache(root: string): UidPaths {
  const file = join(root, '.godot/uid_cache.bin')
  const cache = existsSync(file) ? entries(readFileSync(file)) : new Map<bigint, string>()
  return (uid) => {
    const id = uid === undefined ? undefined : uidNumber(uid)
    return id === undefined ? undefined : cache.get(id)
  }
}
