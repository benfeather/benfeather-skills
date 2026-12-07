// The protocol every shared record speaks (slot, GPU and memory holders and waiters, admissions, lock
// owners, the open game), so two installed tools that would read each other's records differently
// refuse instead of misreading them. A record of another protocol is never reaped or overwritten.

import { ToolError } from './tool-error.ts'

/** The protocol this runtime writes into each shared record and accepts back. */
export const protocol = 1

/** The upgrade that brings every engine-runtime tool in a project to one protocol. */
const upgrade = 'bun update --latest @benfeather/godot-dev @benfeather/blender-cli'

/**
 * `record` as it is written to shared state: stamped with this runtime's protocol.
 * @param record - The record.
 * @returns The record with its protocol.
 */
export const stamped = <T extends object>(record: T): T & { readonly protocol: number } => ({
  ...record,
  protocol,
})

/**
 * The protocol a parsed record names, for messages: `none` for one written before protocols.
 * @param found - The record's protocol field.
 * @returns Its description.
 */
const named = (found: unknown): string =>
  found === undefined ? 'none (written before protocols)' : JSON.stringify(found)

/**
 * Refuses the shared record at `path` unless it speaks this runtime's protocol: PROTOCOL_MISMATCH,
 * naming both protocols and the upgrade. JSON that is no object (null, a list) is no record, and is
 * left to the caller.
 * @param path - The record's file, for the message.
 * @param raw - The parsed file.
 */
export function assertProtocol(path: string, raw: unknown): void {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
  const found: unknown = 'protocol' in raw ? raw.protocol : undefined
  if (found === protocol) return
  const newer = typeof found === 'number' && found > protocol
  throw new ToolError(
    'PROTOCOL_MISMATCH',
    `${path} speaks engine-runtime protocol ${named(found)}, and this tool speaks protocol ${String(protocol)}: tools of two protocols cannot share a machine's engine state. Upgrade ${newer ? 'this tool' : 'the tool that wrote it'}, and every godot-dev and blender-cli on the machine, to their latest releases (\`${upgrade}\` in each project that uses them).`,
    { path, protocol: found ?? null, expected: protocol, upgrade },
  )
}
