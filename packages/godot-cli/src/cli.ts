#!/usr/bin/env bun
import { readFileSync } from 'node:fs'

import {
  inCommitHook,
  type Result,
  runCancellation,
  ToolError,
} from '@benfeather-skills/engine-runtime'

import { helpText, parseArguments, runCommandLine, schemaText } from './core/command.ts'
import { workspace } from './core/context.ts'
import { assertBun } from './core/environment.ts'
import { loadExtensions } from './core/extensions.ts'
import { present } from './core/narrow.ts'
import { execute, type Operation } from './core/operations.ts'
import { resultOutput } from './core/result-output.ts'
import { loadOperations } from './registry.ts'

/** The command line's global flags, and the arguments left once they are taken out. */
export interface Globals {
  readonly args: readonly string[]
  readonly json: boolean
  readonly quiet: boolean
  readonly project: boolean
}

/**
 * Takes the global flags out of `argv`; --project PATH also changes into PATH.
 * @param argv - The command line's arguments.
 * @returns The globals.
 */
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

/**
 * Prints an operation's result: as JSON, quiet as the commit hook shows it, or as its text.
 * @param result - The result.
 * @param json - Whether to print it as JSON.
 * @param quiet - Whether to print the commit hook's short text.
 */
export function printResult(result: Result, json: boolean, quiet: boolean): void {
  const { text, stderr } = resultOutput(result, json, quiet)
  if (stderr) console.error(text)
  else console.log(text)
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
  // Under the commit hook, a killed commit ends the gate with it.
  const cancellation = runCancellation(inCommitHook())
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
    const result = await hook(kind, JSON.parse(read() || '{}'))
    if (result !== null) console.log(JSON.stringify(result))
  } catch (error) {
    console.error(
      `godot-cli hook ${kind}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

async function dispatch({ args, json, quiet }: Globals): Promise<void> {
  if (args[0] === 'mcp' && args[1] === 'serve') {
    const { serve } = await import('./mcp/serve.ts')
    await serve(args[2])
    return
  }
  await runCommandLine(args, async (op, rest, usage) => {
    await runOperation(op, rest, usage, { json, quiet })
  })
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  assertBun(Bun.version)
  const flags = globals(argv)
  const [first] = flags.args
  // A help or schema request takes the operation path, which answers it before reading stdin.
  const describes = flags.args.some((arg) => arg === '--help' || arg === '--schema')
  if (first === 'hook' && !describes) {
    await runHook(flags.args[1] ?? '')
    return
  }
  if (first === 'selftest') {
    const { ownMachine, selftest } = await import('./selftest/selftest.ts')
    process.exitCode = selftest(flags.args.slice(1), flags.json, ownMachine())
    return
  }
  await loadOperations()
  // Verify has a built-in schema and execute selects the tree its extensions come from.
  if (first !== 'verify') await loadExtensions(workspace())
  if (first === undefined || first === 'help' || first === '--help')
    console.log(await helpText(flags.json))
  else await dispatch(flags)
}

/**
 * Reports a call that failed before an operation could: as JSON when `argv` asked for it.
 * @param error - The error.
 * @param argv - The command line's arguments.
 */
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
