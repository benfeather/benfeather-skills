import { createHash } from 'node:crypto'

import { legacyExtensionHashes } from './legacy-extension-hashes.ts'
import { normaliseExtension } from './normalise-extension.ts'

/**
 * How a project's copy of one shipped script matches it, before the bundle's version is weighed: a
 * recognised copy is one godot-dev wrote (a valid trailer, or a frozen legacy hash) with another
 * body, an unmarked copy has no trailer and no known hash, and an edited one has a broken trailer.
 */
export type ExtensionMatch = 'absent' | 'current' | 'recognised' | 'unmarked' | 'edited'

const trailer = '# godot-dev-sha256: '
const hash = (body: Buffer) => createHash('sha256').update(body).digest('hex')

/**
 * Stamps a shipped script with its checksum trailer and matches the project's copy against it.
 *
 * @param shipped - The bundled script's bytes.
 * @param copy - The project's copy of it, or null when the path is vacant.
 * @returns The bytes to install, and how the copy matches them.
 */
export function extensionSource(
  shipped: Buffer,
  copy: Buffer | null,
): { readonly stamped: Buffer; readonly match: ExtensionMatch } {
  const body = normaliseExtension(shipped)
  const stamped = Buffer.concat([body, Buffer.from(`${trailer}${hash(body)}\n`)])
  return { stamped, match: matchOf(copy, body) }
}

function matchOf(copy: Buffer | null, body: Buffer): ExtensionMatch {
  if (copy === null) return 'absent'
  const bytes = normaliseExtension(copy)
  if (bytes.equals(body)) return 'current'
  const stampIndex = bytes.lastIndexOf(`\n${trailer}`)
  if (stampIndex === -1) return legacyExtensionHashes.has(hash(bytes)) ? 'recognised' : 'unmarked'
  const signed = bytes.subarray(0, stampIndex + 1)
  const claimed = bytes.toString('latin1', stampIndex + 1 + trailer.length, bytes.length - 1)
  if (hash(signed) !== claimed) return 'edited'
  return signed.equals(body) ? 'current' : 'recognised'
}
