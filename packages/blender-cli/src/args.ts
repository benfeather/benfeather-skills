// blender-cli's command line: its own options before the command, then the command. A check's
// arguments are parsed as it declares them (checks/); run's options sit before `--`, the script's
// after it.

import { ToolError } from '@benfeather-skills/engine-runtime'

import { check, isCheck, type CheckName } from './checks.ts'
import { asksHelp, parseCheck, type CheckValues } from './checks/arguments.ts'
import { defaultPort } from './mcp.ts'

/** A command blender-cli runs. */
export type Command =
  | {
      readonly kind: 'run'
      readonly script: string
      readonly args: readonly string[]
      readonly gpu: boolean
      readonly blend?: string
    }
  | {
      readonly kind: 'check'
      readonly name: CheckName
      /** Its words as given, for the report, and what they say, for its script. */
      readonly args: readonly string[]
      readonly values: CheckValues
    }
  | { readonly kind: 'job start'; readonly argv: readonly string[] }
  | { readonly kind: 'job wait'; readonly id: string; readonly timeoutS: number }
  | { readonly kind: 'job status'; readonly id?: string }
  | { readonly kind: 'job cancel'; readonly id: string }
  | { readonly kind: 'doctor'; readonly port: number }
  | { readonly kind: 'gui'; readonly port: number; readonly file?: string }
  | { readonly kind: 'gui stop'; readonly port: number }
  | { readonly kind: 'help'; readonly check?: CheckName }

/** The command line: --json, the runs' timeout, and the command. */
export interface Invocation {
  readonly json: boolean
  readonly timeoutS: number | undefined
  readonly command: Command
}

const usage = (message: string) =>
  new ToolError('INVALID_ARGUMENT', `${message} See blender-cli --help.`)

/**
 * A number of seconds an option gives, or INVALID_ARGUMENT.
 * @param option - The option's name, for the error.
 * @param value - The word after the option, if any.
 * @returns The seconds, a finite number of at least 0.
 */
function seconds(option: string, value: string | undefined): number {
  const parsed = Number(value)
  if (value === undefined || !Number.isFinite(parsed) || parsed <= 0)
    throw usage(`${option} takes a number of seconds.`)
  return parsed
}

/** `run`'s own options and the words between them, as its part before `--` gives them. */
interface RunOptions {
  readonly gpu: boolean
  readonly blend: string | undefined
  readonly positional: readonly string[]
}

/**
 * `run`'s part before `--`: --gpu, --blend FILE, and the script with its first arguments.
 * @param own - The words of `run` before `--`.
 * @returns Its flags, script and the script's first arguments.
 */
function runOptions(own: readonly string[]): RunOptions {
  let gpu = false
  let blend: string | undefined
  const positional: string[] = []
  const args = own[Symbol.iterator]()
  for (const arg of args) {
    if (arg === '--gpu') gpu = true
    // --blend takes the next argument, or none at the end
    else if (arg === '--blend') blend = args.next().value ?? ''
    else if (arg.startsWith('-')) throw usage(`run has no option ${arg}; the script's go after --.`)
    else positional.push(arg)
  }
  return { gpu, blend, positional }
}

/**
 * `run`'s options and script, before `--`, and the script's arguments after it.
 * @param rest - The words after `run`.
 * @returns The run command.
 */
function parseRun(rest: readonly string[]): Command {
  const end = rest.indexOf('--')
  const own = end === -1 ? rest : rest.slice(0, end)
  const args = end === -1 ? [] : rest.slice(end + 1)
  const { gpu, blend, positional } = runOptions(own)
  const [script, ...extra] = positional
  if (script === undefined) throw usage('run needs a script.')
  if (blend === '') throw usage('--blend needs a file.')
  return {
    kind: 'run',
    script,
    args: [...extra, ...args],
    gpu,
    ...(blend === undefined ? {} : { blend }),
  }
}

/**
 * How long `job wait` waits by default: minutes, so one call settles a long bake, yet short of a
 * 10-minute shell call so the result still prints.
 */
export const DEFAULT_WAIT_SECONDS = 540

/**
 * `job start COMMAND...`: its mistakes are the caller's to hear now, not the detached worker's.
 * @param argv - The words after `start`.
 * @returns The job start command, or the help its words ask for.
 */
function parseJobStart(argv: readonly string[]): Command {
  const [name, ...rest] = argv
  if (name === undefined) throw usage('job start needs a command, as run or sheet.')
  const command = parseCommand(name, rest)
  return command.kind === 'help' ? command : { kind: 'job start', argv }
}

/**
 * `job start`, `job wait`, `job status` and `job cancel`.
 * @param rest - The words after `job`.
 * @returns The job command.
 */
function parseJob(rest: readonly string[]): Command {
  const [action, ...args] = rest
  const id = args[0]
  if (action === 'start') return parseJobStart(args)
  if (action === 'status')
    return id === undefined ? { kind: 'job status' } : { kind: 'job status', id }
  if (id === undefined) throw usage(`job ${action ?? ''} needs a job ID.`)
  if (action === 'cancel') return { kind: 'job cancel', id }
  if (action !== 'wait') throw usage('job takes start, wait, status or cancel.')
  const at = args.indexOf('--timeout')
  return {
    kind: 'job wait',
    id,
    timeoutS: at === -1 ? DEFAULT_WAIT_SECONDS : seconds('--timeout', args[at + 1]),
  }
}

/**
 * `--port N` among `args` and the words around it; the add-on's default port without one.
 * @param args - The command's words.
 * @returns The port, if `--port` gave one, and the words left.
 */
function portOption(args: readonly string[]): { port: number | undefined; rest: string[] } {
  const at = args.indexOf('--port')
  if (at === -1) return { port: undefined, rest: [...args] }
  const port = Number(args[at + 1])
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw usage('--port takes a port number from 1024 to 65535.')
  return { port, rest: [...args.slice(0, at), ...args.slice(at + 2)] }
}

/**
 * `gui [--port N] [FILE]` and `gui stop [--port N]`.
 * @param args - The words after `gui`.
 * @returns The gui or gui stop command.
 */
function parseGui(args: readonly string[]): Command {
  const { port, rest } = portOption(args)
  const [first, ...more] = rest
  if (first === 'stop') {
    if (more.length > 0) throw usage('gui stop takes only --port.')
    return { kind: 'gui stop', port: port ?? defaultPort }
  }
  if (rest.length > 1 || first?.startsWith('-') === true)
    throw usage('gui takes --port N and one file.')
  return { kind: 'gui', port: port ?? defaultPort, ...(first === undefined ? {} : { file: first }) }
}

/**
 * `doctor [--port N]`.
 * @param args - The words after `doctor`.
 * @returns The doctor command.
 */
function parseDoctor(args: readonly string[]): Command {
  const { port, rest } = portOption(args)
  if (rest.length > 0) throw usage('doctor takes only --port.')
  return { kind: 'doctor', port: port ?? defaultPort }
}

const helpWords = new Set(['help', '--help', '-h'])

/**
 * The command `name` with the arguments after it.
 * @param name - The command's name, if the line had one.
 * @param rest - The words after it.
 * @returns The command, or INVALID_ARGUMENT naming what is wrong.
 */
export function parseCommand(name: string | undefined, rest: readonly string[]): Command {
  if (name === undefined || helpWords.has(name)) return { kind: 'help' }
  if (name === 'run') return parseRun(rest)
  if (isCheck(name)) {
    if (asksHelp(rest)) return { kind: 'help', check: name }
    return { kind: 'check', name, args: rest, values: parseCheck(name, check(name).takes, rest) }
  }
  if (name === 'job') return parseJob(rest)
  if (name === 'doctor') return parseDoctor(rest)
  if (name === 'gui') return parseGui(rest)
  throw usage(`blender-cli has no command ${name}.`)
}

/**
 * The command line `argv` (without the program): blender-cli's options, then the command.
 * @param argv - The words after the program.
 * @returns The options and the command.
 */
export function parseArguments(argv: readonly string[]): Invocation {
  let json = false
  let timeoutS: number | undefined
  let i = 0
  for (; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') json = true
    else if (arg === '--timeout') timeoutS = seconds('--timeout', argv[++i])
    else break
  }
  return { json, timeoutS, command: parseCommand(argv[i], argv.slice(i + 1)) }
}
