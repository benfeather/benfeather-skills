import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { EvalsError } from './evals-error.ts'

/** The folder holding the pinned sources (`sources.json`) and the shared instructions (`AGENTS.md`). */
export const CONDITIONS_DIR = join(import.meta.dirname, '../conditions')

/** Which of a repo's folders are skills: every folder in `dir`, or those a plugin manifest lists. */
export type SkillSelection = { readonly dir: string } | { readonly plugin: string }

/** A repo whose skills a condition includes, at a pinned commit. */
export interface SkillSource {
  /** The prefix its skills get, as `<name>:<skill>`. */
  readonly name: string
  /** Anything `git fetch` accepts. */
  readonly repo: string
  readonly commit: string
  readonly skills: SkillSelection
  /** Skill folders left out, each with the reason, such as one a harness doesn't load as written. */
  readonly exclude?: Readonly<Record<string, string>>
}

/** What the built conditions are made of. */
export interface ConditionsConfig {
  /** The user-level instructions every built condition gets, verbatim. */
  readonly instructions: string
  /** The third-party skills, pinned. */
  readonly upstream: readonly SkillSource[]
  /** The prefix `ours`' skills get; the caller names the folder they come from. */
  readonly ours: { readonly name: string }
}

/** A source's or a named condition's name: safe in a skill prefix and a run folder's name. */
export const NAME = z.string().regex(/^[a-z0-9-]+$/u, 'lowercase letters, digits and hyphens')

const DIR = z.strictObject({ dir: z.string().min(1) })

const SCHEMA = z.strictObject({
  upstream: z.array(
    z.strictObject({
      name: NAME,
      repo: z.string().min(1),
      commit: z.string().regex(/^[0-9a-f]{40}$/u, 'a full commit id'),
      skills: z.union([DIR, z.strictObject({ plugin: z.string().min(1) })]),
      exclude: z.record(z.string().min(1), z.string().min(1)).exactOptional(),
    }),
  ),
  ours: z.strictObject({ name: NAME }),
})

/**
 * Reads the conditions' config: `sources.json` and `AGENTS.md`.
 *
 * @param dir - The folder holding them.
 * @returns The config.
 * @throws EvalsError `bad-condition` when a file is missing or `sources.json` is invalid.
 */
export async function loadConditionsConfig(dir: string): Promise<ConditionsConfig> {
  try {
    const [json, instructions] = await Promise.all([
      readFile(join(dir, 'sources.json'), 'utf8'),
      readFile(join(dir, 'AGENTS.md'), 'utf8'),
    ])
    return { ...SCHEMA.parse(JSON.parse(json)), instructions }
  } catch (error) {
    throw new EvalsError('bad-condition', `${dir} holds no valid conditions config`, {
      cause: error,
    })
  }
}
