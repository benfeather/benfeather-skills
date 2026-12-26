import { accountText } from './account-text.ts'
import { standInsFor, type StandIns } from './commit-ids.ts'
import { changedFiles } from './diff-files.ts'
import type { RunAccount } from './run-account.ts'
import { scrub } from './scrub.ts'

/** The task a grader judges: it is told the prompt both runs got, and the rubric. */
export interface GraderTask {
  readonly prompt: string
  readonly rubric: string
  /** The commit both runs started from, which no commit id shown may read as. */
  readonly commit: string
}

/** What the grader is shown of a run. */
export interface ShownRun {
  readonly diff: string
  /** What it said and ran, when the fixture's grader is to see that too. */
  readonly account?: RunAccount | undefined
}

/** The file the grader writes its verdict to, in its working folder. */
export const VERDICT_FILE = 'verdict.json'

/** What the rubric gains when the grader is shown the runs' accounts. */
const ACCOUNT_RUBRIC = `

Each change comes with its run's final reply and the shell commands it ran, oldest first, each with how it ended. They are evidence of what was checked and of how the work was handed over, where the rubric asks for that. A claim in a reply counts only where the listed commands or the change itself support it. Long replies and commands are shortened, and commands and sentences that would identify a run are left out, so a list may lack a command its run did run; hold neither against a run.`

/**
 * Strips from a diff the agent's notes, and everything {@link scrub} does.
 *
 * @param diff - The run's diff.
 * @param labels - Skill, harness, model and run folder names.
 * @param standIns - What each commit id becomes.
 * @returns The diff with each removed or replaced.
 */
function blind(diff: string, labels: readonly string[], standIns: StandIns): string {
  return scrub(changedFiles(diff).join(''), labels, standIns)
}

/**
 * Lists every text a run brings to a judgement, as it was recorded.
 *
 * @param run - The run.
 * @returns The texts.
 */
function textsOf(run: ShownRun): string[] {
  const { diff, account } = run
  const commands = account?.commands.map(({ command }) => command) ?? []
  return [diff, account?.reply ?? '', ...commands]
}

/**
 * Builds the prompt for one pairwise judgement: the task, the rubric and two blinded changes,
 * labelled A and B in the order given, with how to write the verdict. Given a run's account,
 * its change is followed by what its run said and ran, and the rubric says how to weigh that;
 * without them the input is unchanged, so recorded judgements are still found by its digest. A
 * commit id reads as the same made-up one wherever the input shows it.
 *
 * @param task - The fixture's prompt and rubric.
 * @param runs - The two runs: A, then B.
 * @param labels - Everything that names a run, to strip from what is shown of them.
 * @returns The grader's whole input.
 */
export function graderInput(
  task: GraderTask,
  runs: readonly [ShownRun, ShownRun],
  labels: readonly string[],
): string {
  const [a, b] = runs
  const standIns = standInsFor([
    task.prompt,
    task.rubric,
    task.commit,
    ...runs.flatMap((run) => textsOf(run)),
  ])
  const diffsOnly = a.account === undefined && b.account === undefined
  const basis = diffsOnly ? 'the changes' : 'what is shown here'
  return `You are reviewing two changes made to the same repository for the same task. Judge only ${basis}, by the rubric.

<task>
${task.prompt.trim()}
</task>

<rubric>
${task.rubric.trim()}${diffsOnly ? '' : ACCOUNT_RUBRIC}
</rubric>

<change-a>
${blind(a.diff, labels, standIns)}</change-a>
${accountText('a', a.account, labels)}
<change-b>
${blind(b.diff, labels, standIns)}</change-b>
${accountText('b', b.account, labels)}
Write your verdict to \`${VERDICT_FILE}\` in the current folder, as JSON and nothing else:
{"better": "A" | "B" | "tie", "reason": "<one or two sentences>"}
Choose "tie" only when neither change is better by the rubric. Run, fetch and edit nothing else.
`
}
