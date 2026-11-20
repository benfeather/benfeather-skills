// blender-dev's command line: its own options before the command, then the command. A check's
// arguments all go to its script; run's options sit before `--`, the script's after it.

import { ToolError } from 'dev-runtime'

import { isCheck, type CheckName } from './checks.ts'
import { defaultPort } from './mcp.ts'

/** A command blender-dev runs. */
export type Command =
  | {
      readonly kind: 'run'
      readonly script: string
      readonly args: readonly string[]
      readonly gpu: boolean
      readonly blend?: string
    }
  | { readonly kind: 'check'; readonly name: CheckName; readonly args: readonly string[] }
  | { readonly kind: 'job start'; readonly argv: readonly string[] }
  | { readonly kind: 'job wait'; readonly id: string; readonly timeoutS: number }
  | { readonly kind: 'job status'; readonly id?: string }
  | { readonly kind: 'job cancel'; readonly id: string }
  | { readonly kind: 'doctor'; readonly port: number }
  | {
      readonly kind: 'gui'
      readonly port: number
      readonly file?: string
      readonly desktop: boolean
    }
  | { readonly kind: 'gui stop'; readonly port: number }
  | { readonly kind: 'gui selftest'; readonly port?: number }
  | { readonly kind: 'help' }

/** The command line: --json, the runs' timeout, and the command. */
export interface Invocation {
  readonly json: boolean
  readonly timeoutS: number | undefined
  readonly command: Command
}

const usage = (message: string) =>
  new ToolError('INVALID_ARGUMENT', `${message} See blender-dev --help.`)

/** A number of seconds an option gives, or INVALID_ARGUMENT. */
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

/** `run`'s part before `--`: --gpu, --blend FILE, and the script with its first arguments. */
function runOptions(own: readonly string[]): RunOptions {
  let gpu = false
  let blend: string | undefined
  const positional: string[] = []
  for (let i = 0; i < own.length; i++) {
    const arg = own[i] ?? ''
    if (arg === '--gpu') gpu = true
    else if (arg === '--blend') blend = own[++i] ?? ''
    else if (arg.startsWith('-')) throw usage(`run has no option ${arg}; the script's go after --.`)
    else positional.push(arg)
  }
  return { gpu, blend, positional }
}

/** `run`'s options and script, before `--`, and the script's arguments after it. */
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

/** `job start`, `job wait`, `job status` and `job cancel`. */
/**
 * How long `job wait` waits by default: minutes, so one call settles a long bake, yet short of a
 * 10-minute shell call so the result still prints.
 */
export const DEFAULT_WAIT_SECONDS = 540

function parseJob(rest: readonly string[]): Command {
  const [action, ...args] = rest
  const id = args[0]
  if (action === 'start') {
    if (args.length === 0) throw usage('job start needs a command, as run or sheet.')
    return { kind: 'job start', argv: args }
  }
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

/** `--port N` among `args` and the words around it; the add-on's default port without one. */
function portOption(args: readonly string[]): { port: number | undefined; rest: string[] } {
  const at = args.indexOf('--port')
  if (at === -1) return { port: undefined, rest: [...args] }
  const port = Number(args[at + 1])
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw usage('--port takes a port number from 1024 to 65535.')
  return { port, rest: [...args.slice(0, at), ...args.slice(at + 2)] }
}

/** `gui [--port N] [--desktop] [FILE]`, `gui stop [--port N]` and `gui selftest [--port N]`. */
function parseGui(args: readonly string[]): Command {
  const { port, rest: words } = portOption(args)
  const [first, ...more] = words
  if (first === 'stop' || first === 'selftest') return guiAction(first, more, port)
  const desktop = words.includes('--desktop')
  const rest = words.filter((word) => word !== '--desktop')
  if (rest.length > 1 || rest[0]?.startsWith('-') === true)
    throw usage('gui takes --port N, --desktop and one file.')
  const file = rest[0]
  return {
    kind: 'gui',
    port: port ?? defaultPort,
    desktop,
    ...(file === undefined ? {} : { file }),
  }
}

/** `gui stop` or `gui selftest`, which take only --port. */
function guiAction(
  action: 'stop' | 'selftest',
  more: readonly string[],
  port: number | undefined,
): Command {
  if (more.length > 0) throw usage(`gui ${action} takes only --port.`)
  if (action === 'stop') return { kind: 'gui stop', port: port ?? defaultPort }
  return port === undefined ? { kind: 'gui selftest' } : { kind: 'gui selftest', port }
}

/** The command `name` with the arguments after it. */
export function parseCommand(name: string | undefined, rest: readonly string[]): Command {
  if (name === undefined || name === 'help' || name === '--help' || name === '-h')
    return { kind: 'help' }
  if (name === 'run') return parseRun(rest)
  if (isCheck(name)) return { kind: 'check', name, args: rest }
  if (name === 'job') return parseJob(rest)
  if (name === 'doctor') {
    const { port, rest: extra } = portOption(rest)
    if (extra.length > 0) throw usage('doctor takes only --port.')
    return { kind: 'doctor', port: port ?? defaultPort }
  }
  if (name === 'gui') return parseGui(rest)
  throw usage(`blender-dev has no command ${name}.`)
}

/** The command line `argv` (without the program): blender-dev's options, then the command. */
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
