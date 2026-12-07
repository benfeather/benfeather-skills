import { escapeRegExp } from './escape-regexp.ts'
import { RUN_WORK_PREFIX } from './run-record.ts'

/** What the grader is told about the task: the prompt both runs got, and the rubric. */
export interface GraderTask {
  readonly prompt: string
  readonly rubric: string
}

/** The file the grader writes its verdict to, in its working folder. */
export const VERDICT_FILE = 'verdict.json'

/** Where agents keep their own notes (worklogs, checkpoints), which are no part of the change. */
const NOTES_PATH = /^diff --git "?a\/\.agents\//u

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

/** What a run's temporary folder reads as in every grader input. */
const RUN_WORK_PLACEHOLDER = '<workdir>'

/**
 * Strips from a diff everything that could tell the grader which run made it: the agent's
 * notes, blob ids, refs, commit ids, its temporary folder's path and the given labels, matched
 * case-insensitively.
 *
 * @param diff - The run's diff.
 * @param labels - Condition names, skill names, harness and model names, and run folder names.
 * @returns The diff with each removed or replaced by a placeholder.
 */
function blind(diff: string, labels: readonly string[]): string {
  const kept = diff
    .split(/^(?=diff --git )/mu)
    .filter((file) => !NOTES_PATH.test(file))
    .join('')
    .replaceAll(INDEX_LINE, '')
    .replaceAll(RUN_WORK_PATH, RUN_WORK_PLACEHOLDER)
    .replaceAll(REF, '<ref>')
    .replaceAll(SHA, '<sha>')
  return labels
    .filter((label) => label !== '')
    .toSorted((a, b) => b.length - a.length)
    .reduce(
      (text, label) => text.replaceAll(new RegExp(escapeRegExp(label), 'giu'), '<redacted>'),
      kept,
    )
}

/**
 * Builds the prompt for one pairwise judgement: the task, the rubric and two blinded changes,
 * labelled A and B in the order given, with how to write the verdict.
 *
 * @param task - The fixture's prompt and rubric.
 * @param diffs - The two runs' diffs: A, then B.
 * @param labels - Everything that names a run, to strip from the diffs.
 * @returns The grader's whole input.
 */
export function graderInput(
  task: GraderTask,
  diffs: readonly [string, string],
  labels: readonly string[],
): string {
  const a = blind(diffs[0], labels)
  const b = blind(diffs[1], labels)
  return `You are reviewing two changes made to the same repository for the same task. Judge only the changes, by the rubric.

<task>
${task.prompt.trim()}
</task>

<rubric>
${task.rubric.trim()}
</rubric>

<change-a>
${a}</change-a>

<change-b>
${b}</change-b>

Write your verdict to \`${VERDICT_FILE}\` in the current folder, as JSON and nothing else:
{"better": "A" | "B" | "tie", "reason": "<one or two sentences>"}
Choose "tie" only when neither change is better by the rubric. Run, fetch and edit nothing else.
`
}
