#!/usr/bin/env bun
// blender-cli: headless Blender under the machine's engine controls. Every run takes a slot of the
// repository's engine pool (the one godot-cli's runs take) and a memory limit; one that draws on the
// GPU takes the machine's GPU lease first. --json prints godot-cli's result shape.

import {
  inCommitHook,
  runCancellation,
  type Result,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { DEFAULT_WAIT_SECONDS, parseArguments, type Command, type Invocation } from './args.ts'
import { checkout } from './checkout.ts'
import { check, checkLines, type CheckName } from './checks.ts'
import { checkHelp } from './checks/arguments.ts'
import { doctor } from './doctor.ts'
import { asResult, blenderRun, failureResult, runLog, runRequest, type Session } from './execute.ts'
import { dispatchGui, type GuiCommand } from './gui-command.ts'
import { defaultGuiTimeoutS } from './gui.ts'
import { jobStatus, startJob, stopJob, waitJob } from './jobs.ts'
import { renderResult } from './output.ts'

const help = `usage: blender-cli [--json] [--timeout SECONDS] COMMAND

Runs Blender headless, one process a slot of the repository's engine pool (shared with godot-cli),
claiming and held to a memory limit (BLENDER_CLI_MEMORY_GB, default 8; at 0 no cap, claiming 8) in a
systemd scope, after waiting for BLENDER_CLI_MEMORY_FLOOR_GB to be available. A run that draws on
the GPU first takes one slot of the machine's GPU lease, which every tool shares and which is sized
to the card; inside a command admitted without the GPU (godot-cli render run in software), it fails
GPU_NOT_INHERITED rather than wait for the GPU holding that command's slots and memory.
Every run has blendkit on its sys.path.

The machine's limits live in \${XDG_CONFIG_HOME:-~/.config}/engine-runtime/config.json, a JSON object
of slots (the engine pool, default half the cores), gpuSlots (the GPU lease, default sized to the
card) and memoryBudgetGB (the engine memory, default RAM less 4 GB; 0 turns admission off).
ENGINE_RUNTIME_SLOTS, ENGINE_RUNTIME_GPU_SLOTS and ENGINE_RUNTIME_MEMORY_BUDGET_GB override them.

commands:
  run [--gpu] [--blend FILE] SCRIPT [-- ARGS]
                any Python script; --gpu when it renders or bakes on the GPU, --blend to open FILE
${checkLines().join('\n')}
                (each has its own --help: blender-cli audit --help)
  job start COMMAND   run COMMAND (run or a check) as a job; prints its ID
  job wait ID [--timeout S]   wait for the job to settle (default ${DEFAULT_WAIT_SECONDS} s, inside a
                10-minute shell call), then print its result
  job status [ID]     a job's state and result, or every job's state
  job cancel ID       stop a job's Blender
  doctor [--port N]   Blender, on Linux Xvfb, the memory limits, the slot pool and GPU lease and
                who holds them, and whether a GUI session's MCP add-on answers on port N (default
                9876). A binary it can't find is reported with the commands that install it on
                this OS (it installs nothing); a missing Blender fails BLENDER_NOT_FOUND
  gui [--port N] [FILE]   a live GUI Blender for the MCP add-on, only for what a headless run
                can't give: screenshots of its editors and window, and the user's open session.
                Ready once the add-on answers on port N (default 9876): reuses the session already
                answering there, else starts one on FILE holding a slot and a claim of
                BLENDER_CLI_GUI_MEMORY_GB (default 12) of the engine memory under no cap, on a
                private Xvfb display drawn by the GPU through Vulkan (--timeout: ${defaultGuiTimeoutS} s)
  gui stop [--port N]     close the GUI Blender blender-cli started on port N, never another

options:
  --json              print the result as JSON: {version, ok, operation, jobId, data, error}
  --timeout SECONDS   a run's limit (run: 3600; checks: 600 to 900)`

/**
 * What help prints: a check's own when one is named, else blender-cli's.
 * @param name - The check.
 * @returns The text.
 */
const helpText = (name?: CheckName): string =>
  name === undefined ? help : checkHelp(name, check(name).takes)

type JobCommand = Extract<Command, { kind: `job ${string}` }>

const isJob = (command: Command): command is JobCommand => command.kind.startsWith('job ')
const isGui = (command: Command): command is GuiCommand =>
  command.kind === 'gui' || command.kind.startsWith('gui ')

/**
 * A `job` command's data, run in `ws`.
 * @param inv - The command line, for its options.
 * @param command - The job command.
 * @param session - The caller's folder, environment and Blender.
 * @param ws - The checkout the job belongs to.
 * @returns The command's data.
 */
function dispatchJob(
  inv: Readonly<Invocation>,
  command: JobCommand,
  session: Readonly<Session>,
  ws: Workspace,
): Promise<unknown> {
  if (command.kind === 'job start')
    return startJob(session, ws, { argv: command.argv, cwd: session.cwd, timeoutS: inv.timeoutS })
  if (command.kind === 'job wait') return waitJob(session, ws, command.id, command.timeoutS)
  if (command.kind === 'job status') return Promise.resolve(jobStatus(ws, command.id))
  return stopJob(ws, command.id)
}

/**
 * The command's data, run in the checkout around the caller's folder.
 * @param inv - The command line.
 * @param session - The caller's folder, environment and Blender.
 * @returns The command's data.
 */
function dispatch(inv: Readonly<Invocation>, session: Readonly<Session>): Promise<unknown> {
  const command = inv.command
  if (command.kind === 'help') return Promise.resolve(helpText(command.check))
  const ws = checkout(session.cwd)
  if (isJob(command)) return dispatchJob(inv, command, session, ws)
  if (isGui(command)) return dispatchGui(command, inv.timeoutS ?? defaultGuiTimeoutS, session, ws)
  if (command.kind === 'doctor') return doctor(session, ws, command.port)
  const request = runRequest(command, session.cwd, inv.timeoutS)
  return blenderRun(session, ws, request, runLog(ws, request.operation))
}

/**
 * Prints `result`: one line of JSON with --json, else as text, each part ending in a newline.
 * @param result - The command's result.
 * @param json - Whether --json asked for JSON.
 */
function print(result: Readonly<Result>, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(result)}\n`)
    return
  }
  const text = renderResult(result)
  if (text.stdout !== '')
    process.stdout.write(text.stdout.endsWith('\n') ? text.stdout : `${text.stdout}\n`)
  if (text.stderr !== '') process.stderr.write(`${text.stderr}\n`)
}

/**
 * Runs the command line `argv` and prints its result; returns the exit code.
 * @param argv - The words after the program.
 * @param session - The caller's folder, environment and Blender.
 * @returns The process's exit code: 0 when the command succeeded.
 */
export async function main(argv: readonly string[], session: Readonly<Session>): Promise<number> {
  // A command line that doesn't parse still answers in JSON when --json comes first.
  let json = argv[0] === '--json'
  let result: Result
  try {
    const inv = parseArguments(argv)
    json = inv.json
    const name = inv.command.kind === 'check' ? inv.command.name : inv.command.kind
    result = await asResult(name, null, () => dispatch(inv, session), session.signal)
  } catch (error) {
    result = failureResult('blender-cli', null, error, false)
  }
  print(result, json)
  return result.ok ? 0 : 1
}

if (import.meta.main) {
  const cancellation = runCancellation(inCommitHook())
  process.exitCode = await main(process.argv.slice(2), {
    cwd: process.cwd(),
    env: process.env,
    signal: cancellation.signal,
  })
  cancellation.stop()
}
