// Which words of a documented command reach the game. A godot-dev command's are read through the
// parsers the CLI itself uses (core/arguments.ts for an operation's flags, core/godot-args.ts for
// Godot's command line); master's helper scripts keep the rules their scripts had.
import { acceptedFlags } from '../core/arguments.ts'
import { godotArgs } from '../core/godot-args.ts'
import { present } from '../core/narrow.ts'
import { operations } from '../core/operations.ts'

/**
 * A game option, as a scenario recipe or a documented command passes it. A command-line option no
 * script parses any more (one a refactor dropped) makes a recipe play on without it and fail, or
 * pass, for the wrong reason.
 */
export const OPTION = /^--[a-z][a-z0-9-]*$/u
const LEGACY = /(^|\/)(two_copies|repeat_scenario|run_scenarios|play|godot)\.sh$|^godot$/u
const TOOLKIT = /(^|\/)(dev|godot-dev)$/u

/** A scenario recipe: the script it plays and the game options it passes. */
export type Recipe = Readonly<{ script: string; args?: readonly string[] }>
export type Recipes = Readonly<Record<string, Recipe>>

/** The game options a command passes, and the scenario it plays. */
export type Found = Readonly<{
  options: readonly string[]
  scenario?: string
  /** Options and values after a registered scenario's `--` that its recipe already passes. */
  repeated?: readonly string[]
}>

type Kind = 'scenario run' | 'play' | 'engine run' | 'legacy'
type Command = Readonly<{ at: number; kind: Kind; skip: number }>

// The innermost command on a line: wrappers (`render run --`, `network run --`, offscreen.sh,
// private_net.sh) come first, so the last command start is the one whose options reach the game.
function lastCommand(list: readonly string[]): Command | null {
  let found: Command | null = null
  for (const [i, word] of list.entries()) {
    if (LEGACY.test(word)) found = { at: i, kind: 'legacy', skip: 1 }
    else if (TOOLKIT.test(word)) {
      const [a, b] = [list[i + 1], list[i + 2]]
      if (a === 'scenario' && b === 'run') found = { at: i, kind: 'scenario run', skip: 3 }
      else if (a === 'engine' && b === 'run') found = { at: i, kind: 'engine run', skip: 3 }
      else if (a === 'play') found = { at: i, kind: 'play', skip: 2 }
    }
  }
  return found
}

// The words before and after a command's first --.
function split(rest: readonly string[]): Readonly<{ before: string[]; after: string[] }> {
  const index = rest.indexOf('--')
  return index < 0
    ? { before: [...rest], after: [] }
    : { before: rest.slice(0, index), after: rest.slice(index + 1) }
}

/**
 * The words of an operation's command line that reach the game: those after its --, and any option
 * before it the operation doesn't take, a game option a doc misplaced, which the CLI refuses but
 * which still names what the reader meant to pass.
 */
function toolkitArgs(operation: 'scenario run' | 'play', rest: readonly string[]): string[] {
  const accepted = acceptedFlags(present(operations.get(operation), operation))
  const { before, after } = split(rest)
  return [...before.filter((word) => OPTION.test(word) && !accepted.has(word)), ...after]
}

const scriptPath = (word: string) => word.replace(/^res:\/\//u, '')

type Parsed = { game: string[]; scenario?: string | undefined; repeated?: string[] }

// Each option among the words with the value after it, if any: `--skip-to night`, `--auto-start`.
function optionPairs(list: readonly string[]): string[] {
  return list.flatMap((word, i) => {
    if (!OPTION.test(word)) return []
    const next = list[i + 1]
    return [next !== undefined && !next.startsWith('-') ? `${word} ${next}` : word]
  })
}

// What a command repeats of its recipe after `--`: the same option with the same value (or none).
// A different value overrides the recipe's, as `--skip-to dusk` over `--skip-to night` does.
function repeatedArgs(recipe: Recipe | undefined, game: readonly string[]): string[] {
  if (!recipe?.args) return []
  const own = new Set(optionPairs(recipe.args))
  return optionPairs(game).filter((pair) => own.has(pair))
}

function scenarioRun(rest: readonly string[], recipes: Recipes): Parsed {
  const name = rest.find((word) => !word.startsWith('-')) ?? ''
  const recipe = name === '' || name.endsWith('.gd') ? undefined : recipes[name]
  const scenario = name.endsWith('.gd') ? scriptPath(name) : (recipe?.script ?? '')
  const repeated = repeatedArgs(recipe, split(rest).after)
  return {
    game: toolkitArgs('scenario run', rest),
    scenario: scenario === '' ? undefined : scenario,
    ...(repeated.length > 0 ? { repeated } : {}),
  }
}

// master's helpers: two_copies.sh and repeat_scenario.sh take the game's options after the
// scenario, play.sh after its own --copies N, run_scenarios.sh, godot and godot.sh after --.
function legacy(name: string, rest: readonly string[]): Parsed {
  if (name === 'two_copies.sh' || name === 'repeat_scenario.sh') {
    const at = rest.findIndex((word) => word.endsWith('.gd'))
    return at < 0
      ? { game: [] }
      : { game: rest.slice(at + 1), scenario: scriptPath(present(rest[at], 'the scenario path')) }
  }
  if (name === 'play.sh')
    return { game: rest.filter((word, i) => word !== '--copies' && rest[i - 1] !== '--copies') }
  return { game: split(rest).after }
}

function parse(list: readonly string[], recipes: Recipes): Parsed {
  const command = lastCommand(list)
  if (!command) return { game: [] }
  const rest = list.slice(command.at + command.skip)
  switch (command.kind) {
    case 'scenario run':
      return scenarioRun(rest, recipes)
    case 'play':
      return { game: toolkitArgs('play', rest) }
    case 'engine run':
      return { game: [...godotArgs(split(rest).after).user] }
    case 'legacy':
      return legacy(present(list[command.at], 'the command word').replace(/^.*\//u, ''), rest)
    default:
      return command.kind satisfies never
  }
}

/**
 * The game's options among a command line's words, and the scenario the command plays: the one it
 * names, or the driver it hands drive.gd.
 *
 * @param list - The command line's words, wrappers and all.
 * @param recipes - The manifest's recipes, to find a named scenario's script and options.
 * @returns The options that reach the game, the scenario, and what repeats its recipe.
 */
export function gameOptions(list: readonly string[], recipes: Recipes): Found {
  const { game, scenario, repeated } = parse(list, recipes)
  const driver = game.indexOf('--driver')
  const played = scenario ?? (driver >= 0 ? game[driver + 1] : undefined)
  return {
    options: game.filter((word) => OPTION.test(word)),
    ...(played === undefined || played === '' ? {} : { scenario: scriptPath(played) }),
    ...(repeated ? { repeated } : {}),
  }
}
