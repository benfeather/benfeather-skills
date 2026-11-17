#!/usr/bin/env bun
import './operations/index.ts'
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import { renderUsage } from 'citty'

import { runCancellation } from './core/cancellation.ts'
import { commandTree, parseArguments, runCommandLine, schemaText } from './core/command.ts'
import { packageRoot } from './core/config.ts'
import { inCommitHook, ToolError, workspace } from './core/context.ts'
import { assertBun } from './core/environment.ts'
import {
  execute,
  loadExtensions,
  operations,
  type Operation,
  type Result,
} from './core/operations.ts'
import { isSteps, renderResult, stepNotes } from './core/render.ts'

// A worktree's tools/dev run by absolute path from the main checkout (an agent's shell starts
// there) works on that worktree, as --project would: otherwise its setup rewrites the shared
// pre-commit hook to the worktree's path and its edits land in the main checkout.
function selectOwnCheckout(): void {
  if (!relative(packageRoot, process.cwd()).startsWith('..')) return
  try {
    const here = workspace()
    const own = workspace(packageRoot)
    if (own.hasGit && own.root !== here.root && own.commonDir === here.commonDir)
      process.chdir(own.root)
  } catch {
    /* Outside any checkout, or a toolkit shared between projects: keep the working directory. */
  }
}

/** The command line's global flags, and the arguments left once they are taken out. */
export interface Globals {
  readonly args: readonly string[]
  readonly json: boolean
  readonly quiet: boolean
  readonly project: boolean
}

/** Takes the global flags out of `argv`; --project PATH also changes into PATH. */
export function globals(argv: readonly string[]): Globals {
  const separator = argv.indexOf('--')
  const flags = separator < 0 ? argv : argv.slice(0, separator)
  const forwarded = separator < 0 ? [] : argv.slice(separator)
  const args: string[] = []
  let project = false
  for (let i = 0; i < flags.length; i++) {
    const arg = flags[i]!
    if (arg === '--project') {
      process.chdir(projectPath(flags[++i]))
      project = true
    } else if (arg !== '--json' && arg !== '--quiet') args.push(arg)
  }
  const json = flags.includes('--json')
  return { args: [...args, ...forwarded], json, quiet: flags.includes('--quiet'), project }
}

function projectPath(path: string | undefined): string {
  if (path === undefined || path === '')
    throw new ToolError('INVALID_ARGUMENT', '--project requires a path.')
  return path
}

// The pre-commit hook prints this: a pass is one word and the notes its steps give (which tests
// ran, and why the rest didn't), a failure shows why each failed step failed, without the steps that
// passed.
function quietText(result: Result, root: string): string {
  if (result.ok) {
    const steps = (result.data as { steps?: unknown } | null)?.steps
    const notes = isSteps(steps) ? stepNotes(steps) : ''
    return notes === '' ? 'PASS' : `PASS\n${notes}`
  }
  const error = result.error!
  const details = isSteps(error.details) ? error.details.filter((s) => !s.ok) : error.details
  // Piped through tail, a refused commit can look like a pass: say so in words.
  const commit = inCommitHook() ? '\nThe commit did not happen.' : ''
  return `FAIL\n${renderResult({ ...result, error: { ...error, details } }, root)}${commit}`
}

export function printResult(result: Result, json: boolean, quiet: boolean): void {
  const root = workspace().root
  if (json) console.log(JSON.stringify(result))
  else if (quiet) console.log(quietText(result, root))
  else if (result.ok) console.log(renderResult(result, root))
  else console.error(renderResult(result, root))
}

export async function runOperation(
  op: Operation,
  rest: readonly string[],
  usage: () => Promise<string>,
  { json, quiet }: Readonly<{ json: boolean; quiet: boolean }>,
): Promise<void> {
  const separator = rest.indexOf('--')
  const options = separator < 0 ? rest : rest.slice(0, separator)
  if (options.includes('--schema') || (options.includes('--help') && json)) {
    console.log(schemaText(op))
    return
  }
  if (options.includes('--help')) {
    console.log(await usage())
    return
  }
  const input = parseArguments(op, rest)
  const cancellation = runCancellation()
  const result = await execute(op.name, input, process.cwd(), cancellation.signal).finally(
    cancellation.stop,
  )
  printResult(result, json, quiet)
  process.exitCode = result.ok ? 0 : 1
}

// Hooks run before extensions load and never fail the tool call they wrap: a broken extension,
// a session outside any checkout or a missing formatter must not block the edit that fixes it.
export async function runHook(
  kind: string,
  read = (): string => readFileSync(0, 'utf8'),
): Promise<void> {
  try {
    const { hook } = await import('./operations/hooks.ts')
    const input = JSON.parse(read() || '{}') as Record<string, unknown>
    const result = await hook(kind, input)
    if (result !== null && result !== undefined) console.log(JSON.stringify(result))
  } catch (error) {
    console.error(
      `godot-dev hook ${kind}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

async function printHelp(json: boolean): Promise<void> {
  const list = [...operations.values()].map((op) => ({
    name: op.name,
    description: op.description,
  }))
  if (json) console.log(JSON.stringify({ version: 1, operations: list }))
  else console.log(await renderUsage(commandTree()))
}

async function dispatch({ args, json, quiet }: Globals): Promise<void> {
  if (args[0] === 'mcp' && args[1] === 'serve') {
    const { serve } = await import('./operations/mcp-serve.ts')
    await serve(args[2] ?? 'repo')
    return
  }
  await runCommandLine(args, async (op, rest, usage) => {
    await runOperation(op, rest, usage, { json, quiet })
  })
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  assertBun()
  const flags = globals(argv)
  const [first] = flags.args
  if (first === 'hook') {
    await runHook(flags.args[1] ?? '')
    return
  }
  if (!flags.project) selectOwnCheckout()
  await loadExtensions(workspace())
  if (first === undefined || first === 'help' || first === '--help') await printHelp(flags.json)
  else await dispatch(flags)
}

/** Reports a call that failed before an operation could: as JSON when `argv` asked for it. */
export function reportFailure(error: unknown, argv: readonly string[]): void {
  const failure = {
    code: error instanceof ToolError ? error.code : 'INVALID_ARGUMENT',
    message: error instanceof Error ? error.message : String(error),
    details: error instanceof ToolError ? error.details : null,
    retryable: false,
  }
  const result = { version: 1, ok: false, operation: null, jobId: null, data: null, error: failure }
  const separator = argv.indexOf('--')
  if (argv.slice(0, separator < 0 ? undefined : separator).includes('--json'))
    console.log(JSON.stringify(result))
  else console.error(`${failure.code}: ${failure.message}`)
  process.exitCode = 2
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    reportFailure(error, process.argv)
  }
}
