// A command's help as an agent reads it: every word its fields say, wrapped, with no padding.

/** The longest line help prints, unless one word is longer. */
export const usageWidth = 100

/** One argument of a command: a positional, a switch, or a flag that takes a value. */
export type ArgUsage = Readonly<{
  type: 'positional' | 'boolean' | 'string'
  description?: string
}>

/** A command: its name and description, its arguments by the name they show under, its subcommands. */
export type CommandUsage = Readonly<{
  meta: Readonly<{ name: string; description: string }>
  args: Readonly<Record<string, ArgUsage>>
  subCommands: Readonly<Record<string, CommandUsage>>
}>

/** The program every command is a subcommand of. */
export const program = 'godot-cli'

/**
 * `lead` then `text`, broken at spaces into lines of at most usageWidth, each line after a
 * paragraph's first starting with `indent`.
 * @param text - The text.
 * @param indent - What each wrapped line starts with.
 * @param lead - What the first line starts with, kept as it is.
 * @returns The lines, joined.
 */
function wrapped(text: string, indent = '', lead = ''): string {
  const lines: string[] = []
  let start = lead
  for (const paragraph of text.trimEnd().split('\n')) {
    let line = start
    let gap = ''
    for (const word of paragraph.split(/\s+/u).filter((each) => each !== '')) {
      if (gap !== '' && line.length + 1 + word.length > usageWidth) {
        lines.push(line)
        line = indent
        gap = ''
      }
      line += gap + word
      gap = ' '
    }
    lines.push(line.trimEnd())
    start = indent
  }
  return lines.join('\n')
}

const entry = (name: string, description = ''): string =>
  wrapped(description, '    ', `  ${name}  `)

/**
 * A titled list, or nothing when it has no entries.
 * @param title - The list's title.
 * @param entries - Its entries.
 * @returns The section, as at most one part.
 */
const section = (title: string, entries: readonly string[]): string[] =>
  entries.length === 0 ? [] : [`${title}\n${entries.join('\n')}`]

/**
 * A flag as its help line names it: with its value's name, unless it is a switch.
 * @param name - The flag's name.
 * @param arg - The flag.
 * @returns The flag.
 */
const flagName = (name: string, arg: ArgUsage): string =>
  arg.type === 'boolean' ? `--${name}` : `--${name}=<${name.replaceAll('-', '_')}>`

/**
 * A command's help: its description, its command line, then each argument, flag and subcommand.
 * @param command - The command.
 * @returns The help, its lines at most usageWidth long with no trailing spaces.
 */
export function renderUsage(command: CommandUsage): string {
  const { meta } = command
  const called = meta.name === program ? program : `${program} ${meta.name}`
  const args = Object.entries(command.args)
  const positionals = args.filter(([, arg]) => arg.type === 'positional')
  const flags = args.filter(([, arg]) => arg.type !== 'positional')
  const subCommands = Object.entries(command.subCommands)
  const line = [
    `USAGE ${called}`,
    ...(flags.length > 0 ? ['[OPTIONS]'] : []),
    ...positionals.map(([name]) => `[${name.toUpperCase()}]`),
    ...(subCommands.length > 0 ? [subCommands.map(([name]) => name).join(' | ')] : []),
  ].join(' ')
  return [
    wrapped(meta.description),
    wrapped(line, '  '),
    ...section(
      'ARGUMENTS',
      positionals.map(([name, arg]) => entry(name.toUpperCase(), arg.description)),
    ),
    ...section(
      'OPTIONS',
      flags.map(([name, arg]) => entry(flagName(name, arg), arg.description)),
    ),
    ...section(
      'COMMANDS',
      subCommands.map(([name, child]) => entry(name, child.meta.description)),
    ),
    ...(subCommands.length > 0
      ? [`Use ${called} <command> --help for more information about a command.`]
      : []),
  ].join('\n\n')
}
