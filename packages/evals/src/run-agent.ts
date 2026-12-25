import { mkdir } from 'node:fs/promises'

import { type Activation, activationLog, invokedSkills } from './activation-log.ts'
import { buildSandbox, type Sandbox, settleFiles } from './build-sandbox.ts'
import { EvalsError } from './evals-error.ts'
import { EVALS_VARS } from './evals-vars.ts'
import type { Exec, ExecResult } from './exec.ts'
import type { AgentRequest, Harness } from './harness.ts'
import { assertSawCondition, type Condition } from './load-condition.ts'
import type { Seal, Sealing } from './seal.ts'
import type { Transcript } from './transcript.ts'

/** How long an agent may run before it is killed and the run recorded as it stands. */
export const AGENT_TIMEOUT_MS = 30 * 60 * 1000

/** How long a harness's skills listing may run. */
const LISTING_TIMEOUT_MS = 60 * 1000

/** One headless session: the harness, the condition it sees, and where it works. */
export interface AgentSession {
  readonly harness: Harness
  readonly condition: Condition
  readonly request: AgentRequest
  /** The worktree the agent works in; its shell gets it as `EVALS_WORKTREE`. */
  readonly cwd: string
  /** A folder of stub tools put first on the agent's `PATH`, or undefined for none. */
  readonly bin: string | undefined
  /** An empty or missing folder for the sandbox HOME. */
  readonly homeDir: string
  /** How long the agent may run before it is killed and the session ends as it stands. */
  readonly timeoutMs: number
  /** Stops the agent after this many turns, on a harness with a `turnLimit`; undefined for no limit. */
  readonly maxTurns?: number | undefined
  /** Whether to ask the harness which skills it will load, and refuse a mismatch, before the agent starts. */
  readonly listSkillsFirst: boolean
  /** Hides the rest of the machine from the agent, with a missing folder to make its `/tmp`; undefined leaves it unsealed. */
  readonly sealing: { readonly seal: Seal; readonly tmpDir: string } | undefined
}

/** What a session's process and transcript showed. */
export interface AgentOutcome {
  readonly result: ExecResult
  readonly durationMs: number
  readonly transcript: Omit<Transcript, 'toolCalls'>
  readonly activation: readonly Activation[]
  /** Whether the session's turn limit ended it. */
  readonly stoppedAtLimit: boolean
  /** Why the agent could read the rest of the machine, or null when it was sealed. */
  readonly sealRefusal: string | null
}

/** What a session reaches outside itself. */
export interface AgentContext {
  readonly exec: Exec
  readonly now: () => Date
  /** The environment the harness would otherwise inherit; only its tools and credential carry over. */
  readonly parentEnv: Readonly<Record<string, string | undefined>>
}

/** What a run reaches outside itself. */
export interface RunContext extends AgentContext {
  /** Hides the rest of the machine from the agent; a run it refuses is made and recorded unsealed. */
  readonly seal: Seal
}

/**
 * Lists the skills the harness will load where the agent will run, with the agent's environment
 * less its credential variables, so the listing can't call a model.
 *
 * @param harness - The harness.
 * @param cwd - The agent's folder.
 * @param env - The agent's environment.
 * @param exec - Runs the listing.
 * @returns The skills it lists, or null when the harness has no listing.
 * @throws EvalsError `command-failed` when the listing names none.
 */
async function listSkills(
  harness: Harness,
  cwd: string,
  env: Readonly<Record<string, string>>,
  exec: Exec,
): Promise<readonly string[] | null> {
  const listing = harness.skillsListing
  if (listing === undefined) return null
  const uncredentialed = Object.fromEntries(
    Object.entries(env).filter(([name]) => !harness.credentialVars.includes(name)),
  )
  const result = await exec(listing.command, {
    cwd,
    env: uncredentialed,
    timeoutMs: LISTING_TIMEOUT_MS,
  })
  return listing.parse(result)
}

/**
 * Seals the session's agent off from the machine: it sees its worktree and its HOME, and none of
 * the machine's homes, temp files or repos. A harness on the parent's login file isn't sealed: it
 * saves a refreshed login by replacing that file, and a refresh that isn't saved signs the user out.
 *
 * @param session - The session.
 * @param sandbox - Its HOME and environment.
 * @param program - The harness's program.
 * @param exec - Runs commands unsealed.
 * @returns How to run the agent sealed, or why it can't be.
 */
async function sealAgent(
  session: AgentSession,
  sandbox: Sandbox,
  program: string,
  exec: Exec,
): Promise<Sealing> {
  const { sealing, harness, cwd } = session
  if (sealing === undefined) return { refusal: 'the session asked for no seal' }
  if (sandbox.usesLogin) {
    const vars = harness.credentialVars.join(' or ')
    return { refusal: `${harness.name} runs on your login file, which it rewrites: set ${vars}` }
  }
  await mkdir(sealing.tmpDir)
  return sealing.seal({
    folders: [cwd, sandbox.home],
    tmpDir: sealing.tmpDir,
    env: sandbox.env,
    program,
    exec,
  })
}

/**
 * Builds the options that hold a session to its turn limit.
 *
 * @param session - The session.
 * @returns The options, or none when it has no limit.
 * @throws EvalsError `no-turn-limit` when it has one its harness can't be told.
 */
function turnLimitArgs(session: AgentSession): string[] {
  const { harness, maxTurns } = session
  if (maxTurns === undefined) return []
  if (harness.turnLimit === undefined) {
    throw new EvalsError('no-turn-limit', `${harness.name} can't be told to stop after some turns`)
  }
  return [harness.turnLimit.flag, String(maxTurns)]
}

/**
 * Runs one headless agent session in a sandbox HOME built from the condition, with what the
 * harness switches on by default switched off, then reads its transcript and which skill files
 * it opened, the prompt's invoked skills among them. The agent and its skills listing run sealed
 * when the session asks and the machine can. When the session asks, a harness with a
 * skills listing is asked first which skills it will load, and the session is refused before the
 * agent starts unless they are exactly the condition's.
 *
 * @param session - Harness, condition, request and folders.
 * @param context - Commands, clock and parent environment.
 * @returns What happened; a failing agent is an outcome, not an error.
 * @throws EvalsError `no-credential` when the parent has no credential for the harness,
 * `bad-condition` when its settle probe can't isolate the condition, `command-failed` when its
 * settle probe or skills listing fails, or `stray-skills` or `missing-skills`, before the agent
 * starts, when its skills listing shows skills other than the condition's, or `no-turn-limit` when
 * the session has a limit its harness can't be told.
 */
export async function runAgent(
  session: AgentSession,
  context: AgentContext,
): Promise<AgentOutcome> {
  const { harness, condition, request, cwd, bin, homeDir, timeoutMs } = session
  const limitArgs = turnLimitArgs(session)
  const files = await settleFiles(harness, condition.skills, context.parentEnv, context.exec)
  const sandbox = await buildSandbox({
    files,
    condition,
    harness,
    dir: homeDir,
    parentEnv: context.parentEnv,
    shell: { bin, vars: { [EVALS_VARS.worktree]: cwd } },
  })
  const [program, ...args] = harness.command(request)
  const sealing = await sealAgent(session, sandbox, program, context.exec)
  const exec = 'exec' in sealing ? sealing.exec : context.exec
  const listed = session.listSkillsFirst ? await listSkills(harness, cwd, sandbox.env, exec) : null
  assertSawCondition(condition, listed)
  const started = context.now().getTime()
  const result = await exec([program, ...args, ...limitArgs], {
    cwd,
    env: sandbox.env,
    input: request.prompt,
    timeoutMs,
  })
  const durationMs = context.now().getTime() - started
  const { toolCalls, ...transcript } = harness.parseTranscript(result.stdout, sandbox.skillsRoot)
  const activation = activationLog(
    toolCalls,
    { home: sandbox.home, skillsDir: harness.home.skillsDir, skills: condition.skills },
    invokedSkills(request.prompt, harness.skillMention, condition.skills),
  )
  return {
    result,
    durationMs,
    transcript: { ...transcript, visibleSkills: transcript.visibleSkills ?? listed },
    activation,
    stoppedAtLimit: limitArgs.length > 0 && harness.turnLimit?.reached(result.stdout) === true,
    sealRefusal: 'refusal' in sealing ? sealing.refusal : null,
  }
}
