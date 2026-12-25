import { escapeRegExp } from './escape-regexp.ts'
import { RUN_WORK_PREFIX } from './run-record.ts'

/** A diff's blob ids, which would tie a change to a repo's history. */
const INDEX_LINE = /^index [0-9a-f]+\.\.[0-9a-f]+.*\n/gmu

/** A git ref, which names a branch or tag. */
const REF = /\brefs\/(?:heads|remotes|tags)\/\S+/gu

/** A commit or blob id, full or abbreviated: 7 to 40 hex digits holding a digit and a letter. */
const SHA = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gu

/** A run's temporary folder, from the filesystem root: it differs from run to run, and names evals. */
const RUN_WORK_PATH = new RegExp(
  String.raw`(?:/[\w.+@~-]+)*/${escapeRegExp(RUN_WORK_PREFIX)}[\w-]+`,
  'gu',
)

/** What a label reads as in every grader input. */
export const REDACTED = '<redacted>'

/** What a run's temporary folder reads as in every grader input. */
const RUN_WORK_PLACEHOLDER = '<workdir>'

/**
 * Strips from a text everything that could tell the grader which run it came from: blob ids,
 * refs, commit ids, the run's temporary folder's path and the given labels, matched
 * case-insensitively.
 *
 * @param text - The text.
 * @param labels - Skill, harness, model and run folder names.
 * @returns The text with each removed or replaced by a placeholder.
 */
export function scrub(text: string, labels: readonly string[]): string {
  const kept = text
    .replaceAll(INDEX_LINE, '')
    .replaceAll(RUN_WORK_PATH, RUN_WORK_PLACEHOLDER)
    .replaceAll(REF, '<ref>')
    .replaceAll(SHA, '<sha>')
  return labels
    .filter((label) => label !== '')
    .toSorted((a, b) => b.length - a.length)
    .reduce(
      (scrubbed, label) => scrubbed.replaceAll(new RegExp(escapeRegExp(label), 'giu'), REDACTED),
      kept,
    )
}
