import { escapeRegExp } from './escape-regexp.ts'
import type { RanCommand, RunAccount } from './run-account.ts'
import { REDACTED, scrub } from './scrub.ts'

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
export function accountText(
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
