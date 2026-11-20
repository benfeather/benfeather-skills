import { createHash } from 'node:crypto'

import { legacyExtensionHashes } from './legacy-extension-hashes.ts'
import { normaliseExtension } from './normalise-extension.ts'

/**
 * How a project's copy of one shipped script matches it, before the bundle's version is weighed: a
 * stamped copy is one godot-dev wrote with a valid trailer and another body, a legacy copy is a
 * frozen pre-trailer release (always older), and an edited one has a broken trailer or neither a
 * trailer nor a known hash: only a hand can have made it.
 */
export type ExtensionMatch = 'absent' | 'current' | 'stamped' | 'legacy' | 'edited'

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
  if (stampIndex === -1) return legacyExtensionHashes.has(hash(bytes)) ? 'legacy' : 'edited'
  const signed = bytes.subarray(0, stampIndex + 1)
  const claimed = bytes.toString('latin1', stampIndex + 1 + trailer.length, bytes.length - 1)
  if (hash(signed) !== claimed) return 'edited'
  return signed.equals(body) ? 'current' : 'stamped'
}
