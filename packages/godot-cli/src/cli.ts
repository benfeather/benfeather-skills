#!/usr/bin/env bun
import './registry.ts'
import { readFileSync } from 'node:fs'

import { renderUsage } from 'citty'
import { type Result, runCancellation, inCommitHook, ToolError } from 'dev-runtime'

import {
  commandTree,
  namedOperation,
  parseArguments,
  runCommandLine,
  schemaText,
} from './core/command.ts'
import { workspace } from './core/context.ts'
import { assertBun } from './core/environment.ts'
import { loadExtensions } from './core/extensions.ts'
import { present } from './core/narrow.ts'
import { execute, operations, shortcut, type Operation } from './core/operations.ts'
import { failedCases, isSteps, jobLine, passedJob, renderResult, stepNotes } from './core/render.ts'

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
    const arg = present(flags[i], 'a flag')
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

// The pre-commit hook prints this: a pass is one word, its job and log, and the notes its steps
// give (which tests ran, and why the rest didn't). A failure shows why each failed step failed, without the steps
// that passed, and ends naming them: read through tail, the last lines are the failing step's
// output and its name, not a job id that sends the reader to the job's logs.
function quietText(result: Result, root: string): string {
  if (result.ok) {
    const steps = (result.data as { steps?: unknown } | null)?.steps
    const notes = isSteps(steps) ? stepNotes(steps) : ''
    return ['PASS', passedJob(result, root), notes].filter((part) => part !== '').join('\n')
  }
  const error = present(result.error, 'an error')
  // A failed verdict's message holds its failures in full; the last line names them again.
  const failed = failedCases(error.details)
  const job = jobLine(result)
  const body = renderResult({ ...result, jobId: null }, root)
  const named = failed.length === 0 ? '' : `Failed: ${failed.join(', ')}.`
  // Piped through tail, a refused commit can look like a pass: say so in words.
  const commit = inCommitHook() ? 'The commit did not happen.' : ''
  const closing = [named, commit].filter((part) => part !== '').join(' ')
  return ['FAIL', job, body, closing].filter((part) => part !== '').join('\n')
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
  const result = await execute(op.name, input, process.cwd(), {
    signal: cancellation.signal,
  }).finally(cancellation.stop)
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
    const { hook } = await import('./setup/hooks.ts')
    const input = JSON.parse(read() || '{}') as Record<string, unknown>
    const result = await hook(kind, input)
    if (result !== null && result !== undefined) console.log(JSON.stringify(result))
  } catch (error) {
    console.error(
      `godot-dev hook ${kind}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * Whether a built-in operation's shortcut settled the command line, its result printed: asked
 * before the project's extensions load, so a commit outside the project passes its hook whatever
 * state the project is in. Whatever stops it here (arguments that fail to parse, git failing) is
 * left to the operation's own run to report.
 */
function settledByShortcut({ args, json, quiet }: Globals): boolean {
  try {
    const named = namedOperation(args)
    if (named?.op.shortcut === undefined) return false
    const result = shortcut(named.op, parseArguments(named.op, named.rest), workspace())
    if (result === undefined) return false
    printResult(result, json, quiet)
    return true
  } catch {
    return false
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
    const { serve } = await import('./mcp/serve.ts')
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
  if (first === 'selftest') {
    const { selftest } = await import('./selftest/selftest.ts')
    process.exitCode = selftest(flags.args.slice(1), flags.json)
    return
  }
  if (settledByShortcut(flags)) return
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
