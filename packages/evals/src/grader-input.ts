import { escapeRegExp } from './escape-regexp.ts'
import type { RanCommand, RunAccount } from './run-account.ts'
import { RUN_WORK_PREFIX } from './run-record.ts'

/** What the grader is told about the task: the prompt both runs got, and the rubric. */
export interface GraderTask {
  readonly prompt: string
  readonly rubric: string
}

/** What the grader is shown of a run. */
export interface ShownRun {
  readonly diff: string
  /** What it said and ran, when the fixture's grader is to see that too. */
  readonly account?: RunAccount | undefined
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

/** What a label reads as in every grader input. */
const REDACTED = '<redacted>'

/** What a run's temporary folder reads as in every grader input. */
const RUN_WORK_PLACEHOLDER = '<workdir>'

/**
 * A path in a folder where an agent keeps its skills, settings or notes. The whole path goes,
 * since what follows the folder can name a skill, or show that the run had one.
 */
const AGENT_PATH =
  /(?<![^\s'"`;|&()<>])[^\s'"`;|&()<>]*\.(?:claude|codex|agents)(?![\w-])[^\s'"`;|&()<>]*/gu

/** The longest reply the grader is shown whole; the recorded runs' were at most 3,100 characters. */
const MAX_REPLY_CHARS = 4000

/** The longest command shown whole; half the recorded ones were under 230 characters. */
const MAX_COMMAND_CHARS = 300

/** How much of a run's command list the grader is shown: about 60 commands, a recorded run's usual count. */
const MAX_COMMANDS_CHARS = 12_000

/** What stands for a reply or a command list a run lacks. */
const NOTHING = '(none)'

/** What the rubric gains when the grader is shown the runs' accounts. */
const ACCOUNT_RUBRIC = `

Each change comes with its run's final reply and the shell commands it ran, oldest first, each with how it ended. They are evidence of what was checked and of how the work was handed over, where the rubric asks for that. A claim in a reply counts only where the listed commands or the change itself support it. Long replies and commands are shortened, and names and paths that would identify a run are replaced by placeholders; hold neither against a run.`

/**
 * Strips from a text everything that could tell the grader which run it came from: blob ids,
 * refs, commit ids, the run's temporary folder's path and the given labels, matched
 * case-insensitively.
 *
 * @param text - The text.
 * @param labels - Skill, harness, model and run folder names.
 * @returns The text with each removed or replaced by a placeholder.
 */
function scrub(text: string, labels: readonly string[]): string {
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

/**
 * Strips from a diff the agent's notes, and everything {@link scrub} does.
 *
 * @param diff - The run's diff.
 * @param labels - Skill, harness, model and run folder names.
 * @returns The diff with each removed or replaced by a placeholder.
 */
function blind(diff: string, labels: readonly string[]): string {
  const kept = diff
    .split(/^(?=diff --git )/mu)
    .filter((file) => !NOTES_PATH.test(file))
    .join('')
  return scrub(kept, labels)
}

/**
 * Matches a mention of any labelled skill by its own name, without the `<source>:` its label
 * starts with. A name of one ordinary word, such as `verify`, counts only where the text calls
 * it a skill, and the word "skill" goes with it.
 *
 * @param labels - The labels.
 * @returns The pattern.
 */
function skillMention(labels: readonly string[]): RegExp {
  const forms = labels
    .map((label) => label.slice(label.lastIndexOf(':') + 1))
    .filter((name) => name !== '')
    .toSorted((a, b) => b.length - a.length)
    .flatMap((name) => {
      const named = String.raw`(?:[\w-]+:)?${escapeRegExp(name)}`
      const called = [
        `skills/${named}`,
        String.raw`skill ["'*\x60]*${named}`,
        String.raw`${named}["'*\x60]* skills?`,
      ]
      return name.includes('-') ? called.concat(named) : called
    })
  return new RegExp(String.raw`(?<![\w-])(?:${forms.join('|') || '(?!)'})(?![\w-])`, 'giu')
}

/**
 * Cuts the middle out of a text over a limit, keeping both ends: a script's last lines run it.
 *
 * @param text - The text.
 * @param limit - The most characters to keep.
 * @returns The text, saying how much was cut.
 */
function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text
  const head = Math.ceil((limit * 2) / 3)
  const tail = text.slice(head - limit)
  return `${text.slice(0, head)} […${text.length - limit} characters…] ${tail}`
}

/**
 * Lists a run's commands, one a line; over {@link MAX_COMMANDS_CHARS}, the earliest are left
 * out, since a run checks its work last.
 *
 * @param commands - The commands.
 * @param clean - Blinds a command.
 * @returns The list.
 */
function commandList(commands: readonly RanCommand[], clean: (text: string) => string): string {
  const lines = commands.map(({ command, outcome }) => {
    const line = clean(command)
      .trim()
      .replaceAll(/\s*\n\s*/gu, ' ⏎ ')
    return `[${outcome}] ${shorten(line, MAX_COMMAND_CHARS)}`
  })
  let room = MAX_COMMANDS_CHARS
  const tooMany = lines.findLastIndex((line) => {
    room -= line.length + 1
    return room < 0
  })
  if (tooMany === -1) return lines.join('\n') || NOTHING
  return [`(${tooMany + 1} earlier commands left out)`, ...lines.slice(tooMany + 1)].join('\n')
}

/**
 * Formats what a run said and ran as the grader sees it, blinded by the diff's rules and, since
 * an agent says more of itself here than in its diff, without its skills' own names or any path
 * in its own folders.
 *
 * @param side - `a` or `b`.
 * @param account - The run's account, or undefined when the grader isn't to see it.
 * @param labels - Skill, harness, model and run folder names.
 * @returns The reply and the command list, tagged by side; nothing without an account.
 */
function accountText(
  side: 'a' | 'b',
  account: RunAccount | undefined,
  labels: readonly string[],
): string {
  if (account === undefined) return ''
  const mention = skillMention(labels)
  const clean = (text: string): string =>
    scrub(text.replaceAll(AGENT_PATH, '<path>').replaceAll(mention, REDACTED), labels)
  const reply = shorten(clean(account.reply ?? '').trim(), MAX_REPLY_CHARS) || NOTHING
  return `
<reply-${side}>
${reply}
</reply-${side}>

<commands-${side}>
${commandList(account.commands, clean)}
</commands-${side}>
`
}

/**
 * Builds the prompt for one pairwise judgement: the task, the rubric and two blinded changes,
 * labelled A and B in the order given, with how to write the verdict. Given a run's account,
 * its change is followed by what its run said and ran, and the rubric says how to weigh that;
 * without them the input is unchanged, so recorded judgements are still found by its digest.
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
${blind(a.diff, labels)}</change-a>
${accountText('a', a.account, labels)}
<change-b>
${blind(b.diff, labels)}</change-b>
${accountText('b', b.account, labels)}
Write your verdict to \`${VERDICT_FILE}\` in the current folder, as JSON and nothing else:
{"better": "A" | "B" | "tie", "reason": "<one or two sentences>"}
Choose "tie" only when neither change is better by the rubric. Run, fetch and edit nothing else.
`
}
