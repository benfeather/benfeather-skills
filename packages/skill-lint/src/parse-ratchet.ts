import { z } from 'zod'

import type { Ratchet } from './ratchet.ts'
import { RULE_IDS } from './rule-id.ts'
import { SkillLintError } from './skill-lint-error.ts'

const SCHEMA = z.record(z.string(), z.partialRecord(z.enum(RULE_IDS), z.array(z.string())))

/**
 * Parses the ratchet allowlist's JSON text. Empty text is an empty allowlist.
 *
 * @param text - The file's contents.
 * @returns The allowlist.
 * @throws SkillLintError `bad-ratchet` when the text is not a valid allowlist.
 */
export function parseRatchet(text: string): Ratchet {
  try {
    return SCHEMA.parse(text.trim() === '' ? {} : JSON.parse(text))
  } catch (error) {
    throw new SkillLintError('bad-ratchet', 'The ratchet allowlist is not valid', { cause: error })
  }
}
