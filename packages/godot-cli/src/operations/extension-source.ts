import { createHash } from 'node:crypto'

import { legacyExtensionHashes } from './legacy-extension-hashes.ts'
import { normaliseExtension } from './normalise-extension.ts'

/** How a project's copy of a shipped script relates to the bundled one. */
export type ExtensionState = 'absent' | 'older' | 'current' | 'newer' | 'edited'

const trailer = '# godot-dev-sha256: '
const hash = (body: Buffer) => createHash('sha256').update(body).digest('hex')
const versionOf = (source: string) => Number(/^const VERSION := (\d+)$/mu.exec(source)?.[1] ?? 0)

/** Stamps shipped bytes and classifies the project's copy against them. */
export function extensionSource(
  shipped: Buffer,
  copy: Buffer | null,
): { readonly stamped: Buffer; readonly found: ExtensionState } {
  const body = normaliseExtension(shipped)
  const stamped = Buffer.concat([body, Buffer.from(`${trailer}${hash(body)}\n`)])
  return { stamped, found: stateOf(copy, body, stamped) }
}

function stateOf(copy: Buffer | null, body: Buffer, stamped: Buffer): ExtensionState {
  if (copy === null) return 'absent'
  const bytes = normaliseExtension(copy)
  if (bytes.equals(stamped) || bytes.equals(body)) return 'current'

  const text = bytes.toString('latin1')
  const stampIndex = text.lastIndexOf(`\n${trailer}`)
  const marked = stampIndex !== -1
  const recognised = marked
    ? hash(bytes.subarray(0, stampIndex + 1)) === text.slice(stampIndex + 1 + trailer.length, -1)
    : legacyExtensionHashes.has(hash(bytes))
  if (marked && !recognised) return 'edited'
  // Older installers wrote no trailer, so a higher unmarked version still needs a live check.
  if (versionOf(text) > versionOf(body.toString('latin1'))) return 'newer'
  return recognised ? 'older' : 'edited'
}
