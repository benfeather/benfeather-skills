// Reading one holder or waiter record back from its file: strict about the process identity a
// liveness check needs, lenient about the rest, so a live holder with a malformed field still counts.

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

import { z } from 'zod'

import { assertProtocol } from './protocol.ts'
import type { SlotHolder } from './slot-holder.ts'

/**
 * What a holder or waiter record must have whole to be read: its process identity, or no liveness
 * check can be made. The rest is read leniently (recordOf), so a live holder with a malformed
 * amount still counts.
 */
const identitySchema = z.looseObject({
  token: z.unknown().optional(),
  pid: z.number().int().positive(),
  identity: z.string(),
})
const budgetSchema = z.object({
  size: z.number().nonnegative(),
  source: z.string(),
  off: z.literal(true).optional(),
})

/**
 * An amount of the pool as a record holds it: NaN when malformed, which holds counts as the whole.
 * @param value - The record's amount.
 * @returns The amount, or 0.
 */
const amountOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : Number.NaN
const textOf = (value: unknown, otherwise: string): string =>
  typeof value === 'string' ? value : otherwise

/**
 * A record read back from `raw`, or undefined when it has no whole process identity; its token is
 * its file's name (`named`) when it carries none, so a live holder still counts.
 * @param raw - The parsed file.
 * @param named - The file's name.
 * @returns The record, or undefined.
 */
function recordOf(raw: unknown, named: string): SlotHolder | undefined {
  const parsed = identitySchema.safeParse(raw)
  if (!parsed.success) return undefined
  const { token, pid, identity, ...rest } = parsed.data
  const budget = budgetSchema.safeParse(rest['budget'])
  return {
    token: typeof token === 'string' ? token : named,
    pid,
    identity,
    ...(typeof rest['namespace'] === 'string' ? { namespace: rest['namespace'] } : {}),
    slots: amountOf(rest['slots']),
    covers: amountOf(rest['covers']),
    operation: textOf(rest['operation'], 'an unknown launch'),
    checkout: textOf(rest['checkout'], ''),
    job: typeof rest['job'] === 'string' ? rest['job'] : null,
    since: textOf(rest['since'], ''),
    ...(typeof rest['parent'] === 'string' ? { parent: rest['parent'] } : {}),
    ...(Number.isFinite(amountOf(rest['limit'])) ? { limit: amountOf(rest['limit']) } : {}),
    ...(Number.isFinite(amountOf(rest['of'])) ? { of: amountOf(rest['of']) } : {}),
    ...(rest['lasting'] === true ? { lasting: true as const } : {}),
    ...(budget.success
      ? {
          budget: {
            size: budget.data.size,
            source: budget.data.source,
            ...(budget.data.off === true ? { off: true as const } : {}),
          },
        }
      : {}),
  }
}

/**
 * Reads one holder or waiter record; undefined mid-write, once removed, or without an identity.
 * One of another protocol fails PROTOCOL_MISMATCH (assertProtocol), so it is never reaped.
 *
 * @param path - The record's file.
 * @param unsized - The size a record that names none judged its pool by (Pool.unsized), if any.
 * @returns The record, with the size it judged its pool by when it names none and `unsized` is
 *   given.
 */
export function readRecord(path: string, unsized?: number): SlotHolder | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Mid-write, or removed as it was read.
    return undefined
  }
  assertProtocol(path, raw)
  const record = recordOf(raw, basename(path, '.json'))
  if (record === undefined || unsized === undefined || record.of !== undefined) return record
  return { ...record, of: unsized }
}
