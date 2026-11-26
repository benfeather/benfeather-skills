import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { files, ToolError, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { firstParty } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { define } from '../core/operations.ts'
import { gameOptions, OPTION, type Found, type Recipes } from './game-options.ts'

interface Command {
  readonly path: string
  readonly line: number
  readonly text: string
}

/** A line of text and its number. */
type Line = Readonly<{ line: number; text: string }>

// A command's words, quotes and backticks taken as spaces.
function words(line: string): string[] {
  return line
    .replaceAll(/[`'"]/gu, ' ')
    .split(/\s+/u)
    .filter((word) => word !== '')
}

// Joins each line ending in a backslash to the next, keeping the first line's number.
function joined(lines: readonly Line[]): Line[] {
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

/** Every "--name" string literal in a first-party script: the options the game can parse. */
function knownOptions(ws: Workspace): Set<string> {
  const known = new Set<string>()
  for (const path of files(ws).filter((p) => p.endsWith('.gd') && firstParty(p)))
    for (const match of readFileSync(join(ws.root, path), 'utf8').matchAll(
      /"(--[a-z][a-z0-9-]*)"/gu,
    ))
      known.add(present(match[1], 'an option'))
  return known
}

// A scenario's header: its comment lines up to the first line of code.
function headerCommands(path: string, text: string): (Command & { recipe: boolean })[] {
  const header: { line: number; text: string }[] = []
  for (const [index, line] of text.split('\n').entries()) {
    if (!/^(extends|class_name|@|#)/u.test(line) && line.trim() !== '') break
    if (line.startsWith('#')) header.push({ line: index + 1, text: line.replace(/^#+\s?/u, '') })
  }
  return joined(header).map((entry) => ({
    path,
    line: entry.line,
    text: entry.text,
    recipe: entry.text.trim().startsWith('run_scenarios.sh:'),
  }))
}

// Each command in a document's fenced blocks and code spans, a fence's lines continued with \ joined.
function documentCommands(path: string, text: string): Command[] {
  const commands: Command[] = []
  let block: { line: number; text: string }[] | null = null
  for (const [index, line] of text.split('\n').entries()) {
    if (/^\s*(```|~~~)/u.test(line)) {
      if (block) {
        commands.push(...joined(block).map((entry) => ({ path, ...entry })))
        block = null
      } else block = []
    } else if (block) block.push({ line: index + 1, text: line })
    else
      for (const span of line.matchAll(/`([^`]+)`/gu))
        commands.push({ path, line: index + 1, text: present(span[1], 'an option') })
  }
  return commands
}

function lineOf(text: string, needle: string): number {
  const index = text.indexOf(needle)
  return index < 0 ? 1 : text.slice(0, index).split('\n').length
}

interface Use {
  readonly where: Command
  readonly found: Found
}

function recipeUses(ws: Workspace, manifest: string, recipes: Recipes): Use[] {
  const text = readFileSync(join(ws.root, manifest), 'utf8')
  return Object.entries(recipes).map(([name, recipe]) => ({
    where: {
      path: manifest,
      line: lineOf(text, `"${name}":`),
      text: `${name}: ${(recipe.args ?? []).join(' ')}`,
    },
    found: {
      options: (recipe.args ?? []).filter((word) => OPTION.test(word)),
      scenario: recipe.script,
    },
  }))
}

// The scripts the recipes name and every other script beside the runner: the scenarios.
function headerUses(ws: Workspace, all: readonly string[], recipes: Recipes): Use[] {
  const runner = config(ws).scenarios?.runner
  const scripts = new Set([
    ...Object.values(recipes).map((recipe) => recipe.script),
    ...(runner === undefined || runner === ''
      ? []
      : all.filter((p) => p.endsWith('.gd') && dirname(p) === dirname(runner) && p !== runner)),
  ])
  return [...scripts]
    .filter((p) => all.includes(p))
    .toSorted()
    .flatMap((path) => headerCommands(path, readFileSync(join(ws.root, path), 'utf8')))
    .map((where) => ({
      where,
      found: where.recipe
        ? {
            options: words(where.text.trim().replace(/^run_scenarios\.sh:/u, '')).filter(
              (word) => OPTION.test(word) && word !== '--alone',
            ),
          }
        : gameOptions(words(where.text), recipes),
    }))
}

function documentUses(
  ws: Workspace,
  all: readonly string[],
  patterns: readonly string[],
  recipes: Recipes,
): Use[] {
  const globs = (negated: boolean) =>
    patterns
      .filter((pattern) => pattern.startsWith('!') === negated)
      .map((pattern) => new Bun.Glob(pattern.replace(/^!/u, '')))
  const [included, excluded] = [globs(false), globs(true)]
  return all
    .filter(
      (p) =>
        p.endsWith('.md') && included.some((g) => g.match(p)) && !excluded.some((g) => g.match(p)),
    )
    .flatMap((path) => documentCommands(path, readFileSync(join(ws.root, path), 'utf8')))
    .map((where) => ({ where, found: gameOptions(words(where.text), recipes) }))
}

type Allowed = Readonly<Record<string, readonly string[]>>

/** What a use gets wrong: each option no script parses, and each repeat of its recipe's. */
function useProblems(
  { where, found }: Use,
  known: ReadonlySet<string>,
  allowedBy: Allowed,
): string[] {
  const allowed = [
    ...(allowedBy[where.path] ?? []),
    ...(found.scenario === undefined || found.scenario === ''
      ? []
      : (allowedBy[found.scenario] ?? [])),
  ]
  const unparsed = found.options
    .filter((option) => !known.has(option) && !allowed.includes(option))
    .map(
      (option) =>
        `${where.path}:${where.line}: ${option} is parsed by no script: ${where.text.trim()}`,
    )
  const repeated = (found.repeated ?? []).map(
    (pair) =>
      `${where.path}:${where.line}: the recipe already passes ${pair}; drop it after --: ${where.text.trim()}`,
  )
  return [...unparsed, ...repeated]
}

/**
 * Each game option a recipe, a scenario header or a documented command passes and no script parses,
 * and each option a `scenario run` command repeats after `--` that its recipe already passes.
 */
export function checkOptions(ws: Workspace): string[] {
  const profile = config(ws)
  const policy = profile.options ?? { documents: ['docs/**/*.md'], allowed: {} }
  const known = knownOptions(ws)
  const all = files(ws).filter((p) => firstParty(p))
  const manifest = profile.scenarios?.manifest ?? ''
  const listed = manifest !== '' && all.includes(manifest)
  const recipes: Recipes = listed
    ? (JSON.parse(readFileSync(join(ws.root, manifest), 'utf8')) as Recipes)
    : {}
  const uses = [
    ...(listed ? recipeUses(ws, manifest, recipes) : []),
    ...headerUses(ws, all, recipes),
    ...documentUses(ws, all, policy.documents, recipes),
  ]
  return uses.flatMap((use) => useProblems(use, known, policy.allowed))
}

export function assertOptions(ws: Workspace): { checked: true } {
  const problems = checkOptions(ws)
  if (problems.length > 0)
    throw new ToolError(
      'OPTIONS_FAILED',
      `${problems.length} commands pass an option no script parses, or repeat one their recipe passes. Drop each repeat; drop each unparsed option, or name the option that replaced it (a scenario still to rebuild may keep its option in godot-dev.json's options.allowed).`,
      problems,
    )
  return { checked: true }
}

define({
  name: 'check options',
  description:
    "Fail a game option (such as a dropped --stop) that a scenario recipe, a scenario header or a documented command passes when no GDScript parses it, and a scenario run command that repeats after -- an option and value its recipe already passes (a stale doc line). A godot-dev command is read as the CLI reads it: its own flags are those its operation takes (a --no-<name> only where a field is so named), any other option before its -- is a misplaced game option, and engine run's game options are those after Godot's own --. Run it after renaming or dropping a command-line option, or editing recipes or testing docs.",
  schema: z.object({}).strict(),
  handler: (ctx) => assertOptions(ctx.ws),
})
