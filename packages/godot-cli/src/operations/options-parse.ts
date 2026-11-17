import { present } from '../core/narrow.ts'
import { operations } from '../core/operations.ts'

// A game option, as a scenario recipe or a documented command passes it. A command-line option that
// no script parses any more (one a refactor dropped) makes a recipe play
// on without it and fail, or pass, for the wrong reason.
export const OPTION = /^--[a-z][a-z0-9-]*$/u
const LEGACY = /(^|\/)(two_copies|repeat_scenario|run_scenarios|play|godot)\.sh$|^godot$/u
const TOOLKIT = /(^|\/)(dev|godot-dev)$/u

/** A line of text and its number. */
export type Line = Readonly<{ line: number; text: string }>

/** A scenario recipe: the script it plays and the game options it passes. */
export type Recipe = Readonly<{ script: string; args?: readonly string[] }>
export type Recipes = Readonly<Record<string, Recipe>>

/** The game options a command passes, and the scenario it plays. */
export interface Found {
  readonly options: readonly string[]
  readonly scenario?: string
  /** Options and values after a registered scenario's `--` that its recipe already passes. */
  readonly repeated?: readonly string[]
}

export function words(line: string): string[] {
  return line
    .replaceAll(/[`'"]/gu, ' ')
    .split(/\s+/u)
    .filter((word) => word !== '')
}

// Joins each line ending in a backslash to the next, keeping the first line's number.
export function joined(lines: readonly Line[]): Line[] {
  const out: Line[] = []
  let pending: Line | null = null
  for (const entry of lines) {
    const continued = /\\\s*$/u.test(entry.text)
    const text = entry.text.replace(/\\\s*$/u, ' ')
    pending = pending ? { line: pending.line, text: pending.text + text } : { ...entry, text }
    if (!continued) {
      out.push(pending)
      pending = null
    }
  }
  if (pending) out.push(pending)
  return out
}

type Kind = 'scenario' | 'play' | 'engine' | 'legacy'
// The innermost command on a line: wrappers (`render run --`, `network run --`, offscreen.sh,
// private_net.sh) come first, so the last command start is the one whose options reach the game.
function lastCommand(list: readonly string[]): { at: number; kind: Kind; skip: number } | null {
  let found: { at: number; kind: Kind; skip: number } | null = null
  for (let i = 0; i < list.length; i++) {
    const word = present(list[i], 'a word')
    if (LEGACY.test(word)) found = { at: i, kind: 'legacy', skip: 1 }
    else if (TOOLKIT.test(word)) {
      const [a, b] = [list[i + 1], list[i + 2]]
      if (a === 'scenario' && b === 'run') found = { at: i, kind: 'scenario', skip: 3 }
      else if (a === 'engine' && b === 'run') found = { at: i, kind: 'engine', skip: 3 }
      else if (a === 'play') found = { at: i, kind: 'play', skip: 2 }
    }
  }
  return found
}

function afterSeparator(rest: readonly string[], count = 1): string[] {
  let index = -1
  for (let n = 0; n < count; n++) {
    index = rest.indexOf('--', index + 1)
    if (index < 0) return []
  }
  return rest.slice(index + 1)
}

const GLOBAL_FLAGS = ['--json', '--quiet', '--project', '--help', '--schema', '--input']
// The options before a toolkit command's `--` that are none of its own flags: game options a doc
// misplaced, which the CLI refuses, but which still name what the reader meant to pass.
function misplaced(operation: string, before: readonly string[]): string[] {
  const op = operations.get(operation)
  if (!op) return []
  const own = new Set([
    ...GLOBAL_FLAGS,
    ...Object.keys(op.schema.shape).flatMap((key) => {
      const name = key.replaceAll(/[A-Z]/gu, (char) => `-${char.toLowerCase()}`)
      return [`--${name}`, `--no-${name}`]
    }),
  ])
  return before.filter((word) => OPTION.test(word) && !own.has(word))
}

function beforeSeparator(rest: readonly string[]): readonly string[] {
  const index = rest.indexOf('--')
  return index < 0 ? rest : rest.slice(0, index)
}

function scriptPath(word: string): string {
  return word.replace(/^res:\/\//u, '')
}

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
// A different value overrides the recipe's, as `--seed 3` over `--seed 1` does, and is kept.
function repeatedArgs(recipe: Recipe | undefined, game: readonly string[]): string[] {
  if (!recipe?.args) return []
  const own = new Set(optionPairs(recipe.args))
  return optionPairs(game).filter((pair) => own.has(pair))
}

function toolkitArgs(operation: string, rest: readonly string[]): string[] {
  return [...misplaced(operation, beforeSeparator(rest)), ...afterSeparator(rest)]
}

function scenarioRun(rest: readonly string[], recipes: Recipes): Parsed {
  const name = rest.find((word) => !word.startsWith('-')) ?? ''
  const recipe = name === '' || name.endsWith('.gd') ? undefined : recipes[name]
  const scenario = name.endsWith('.gd') ? scriptPath(name) : (recipe?.script ?? '')
  const repeated = repeatedArgs(recipe, afterSeparator(rest))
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
  return { game: afterSeparator(rest) }
}

function parse(list: readonly string[], recipes: Recipes): Parsed {
  const command = lastCommand(list)
  if (!command) return { game: [] }
  const rest = list.slice(command.at + command.skip)
  if (command.kind === 'scenario') return scenarioRun(rest, recipes)
  if (command.kind === 'play') return { game: toolkitArgs('play', rest) }
  if (command.kind === 'engine') return { game: afterSeparator(rest, 2) }
  return legacy(present(list[command.at], 'the command word').replace(/^.*\//u, ''), rest)
}

// The game's options among a command line's words, and the scenario the command plays: the one
// it names, or the driver it hands drive.gd.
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
