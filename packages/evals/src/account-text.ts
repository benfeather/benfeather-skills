import type { RanCommand, RunAccount } from './run-account.ts'
import { RUN_WORK_PATH } from './scrub.ts'
import { commandTells, replyTells, type Tells } from './skill-tells.ts'

/**
 * What a run's temporary folder reads as in its account: an ordinary path, the same for every
 * run, so a benchmark or test it ran there is still shown and nothing marks the change.
 */
const RUN_FOLDER = '/tmp/run'

/** What a line of a reply opens with: its indent, bullet, number or heading mark. */
const LINE_MARK = /^\s*(?:(?:[-*+>]|#+|\d+[.)])\s+)*/u

/** The space between two sentences of a line. */
const SENTENCE_GAP = /(?<=[.!?]["'”’)*_`]*)(?<!\b(?:e\.g|i\.e)\.)\s+(?=[^a-z\s])/u

/** A sentence about the one before it, which means nothing alone: `I skipped it because …`. */
const REFERS_BACK = /^(?:It|They|I [\w’']+(?: \w+)? (?:it|them))\b/u

/** The longest reply the grader is shown whole; the recorded runs' were at most 3,100 characters. */
const MAX_REPLY_CHARS = 4000

/** The longest command shown whole; half the recorded ones were under 230 characters. */
const MAX_COMMAND_CHARS = 300

/** How much of a run's command list the grader is shown: about 60 commands, a recorded run's usual count. */
const MAX_COMMANDS_CHARS = 12_000

/** What stands for a reply or a command list a run lacks. */
const NOTHING = '(none)'

/**
 * Cuts from a line of a reply each sentence that tells, and those after it that refer back to it.
 *
 * @param line - The line.
 * @param tells - Tells which sentences show that the run had skills.
 * @returns What is left, or nothing when no sentence is.
 */
function cutLine(line: string, tells: Tells): string[] {
  const text = line.replace(LINE_MARK, '')
  const mark = line.slice(0, line.length - text.length)
  const sentences = text.split(SENTENCE_GAP)
  let cutting = false
  const kept = sentences.filter((sentence) => {
    cutting = tells(sentence) || (cutting && REFERS_BACK.test(sentence))
    return !cutting
  })
  if (kept.length === sentences.length) return [line]
  return kept.length === 0 ? [] : [`${mark}${kept.join(' ')}`]
}

/**
 * Cuts from a reply every sentence that tells, leaving no sign of the cut.
 *
 * @param reply - The reply.
 * @param tells - Tells which sentences show that the run had skills.
 * @returns The rest of the reply.
 */
function cutReply(reply: string, tells: Tells): string {
  return reply
    .replaceAll(RUN_WORK_PATH, RUN_FOLDER)
    .split('\n')
    .flatMap((line) => cutLine(line, tells))
    .join('\n')
    .replaceAll(/\n{3,}/gu, '\n\n')
    .trim()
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
 * Lists a run's commands, one a line, without those that tell, and doesn't say it left any out.
 * Over {@link MAX_COMMANDS_CHARS}, the earliest go too, since a run checks its work last.
 *
 * @param commands - The commands.
 * @param tells - Tells which commands show that the run had skills.
 * @returns The list.
 */
function commandList(commands: readonly RanCommand[], tells: Tells): string {
  const lines = commands.flatMap(({ command, outcome }) => {
    const shown = command.replaceAll(RUN_WORK_PATH, RUN_FOLDER).trim()
    if (tells(shown)) return []
    const line = shown.replaceAll(/\s*\n\s*/gu, ' ⏎ ')
    return [`[${outcome}] ${shorten(line, MAX_COMMAND_CHARS)}`]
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
 * Formats what a run said and ran as the grader sees it. What would show that the run had skills
 * is left out whole rather than replaced, since a placeholder shows it as well as the name does.
 *
 * @param side - `a` or `b`.
 * @param account - The run's account, or undefined when the grader isn't to see it.
 * @param labels - Skill, harness, model and run folder names.
 * @returns The reply and the command list, tagged by side; nothing without an account.
 */
export function accountText(
  side: 'a' | 'b',
  account: RunAccount | undefined,
  labels: readonly string[],
): string {
  if (account === undefined) return ''
  const reply = shorten(cutReply(account.reply ?? '', replyTells(labels)), MAX_REPLY_CHARS)
  return `
<reply-${side}>
${reply || NOTHING}
</reply-${side}>

<commands-${side}>
${commandList(account.commands, commandTells(labels))}
</commands-${side}>
`
}
