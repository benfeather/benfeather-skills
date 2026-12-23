import { type Activation, activationLog, invokedSkills } from './activation-log.ts'
import { buildSandbox, settleFiles } from './build-sandbox.ts'
import { EVALS_VARS } from './evals-vars.ts'
import type { Exec, ExecResult } from './exec.ts'
import type { AgentRequest, Harness } from './harness.ts'
import { assertSawCondition, type Condition } from './load-condition.ts'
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
  /** Whether to ask the harness which skills it will load, and refuse a mismatch, before the agent starts. */
  readonly listSkillsFirst: boolean
}

/** What a session's process and transcript showed. */
export interface AgentOutcome {
  readonly result: ExecResult
  readonly durationMs: number
  readonly transcript: Omit<Transcript, 'toolCalls'>
  readonly activation: readonly Activation[]
}

/** What a session reaches outside itself. */
export interface AgentContext {
  readonly exec: Exec
  readonly now: () => Date
  /** The environment the harness would otherwise inherit; only its tools and credential carry over. */
  readonly parentEnv: Readonly<Record<string, string | undefined>>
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
 * Runs one headless agent session in a sandbox HOME built from the condition, with what the
 * harness switches on by default switched off, then reads its transcript and which skill files
 * it opened, the prompt's invoked skills among them. When the session asks, a harness with a
 * skills listing is asked first which skills it will load, and the session is refused before the
 * agent starts unless they are exactly the condition's.
 *
 * @param session - Harness, condition, request and folders.
 * @param context - Commands, clock and parent environment.
 * @returns What happened; a failing agent is an outcome, not an error.
 * @throws EvalsError `no-credential` when the parent has no credential for the harness,
 * `bad-condition` when its settle probe can't isolate the condition, `command-failed` when its
 * settle probe or skills listing fails, or `stray-skills` or `missing-skills`, before the agent
 * starts, when its skills listing shows skills other than the condition's.
 */
export async function runAgent(
  session: AgentSession,
  context: AgentContext,
): Promise<AgentOutcome> {
  const { harness, condition, request, cwd, bin, homeDir, timeoutMs } = session
  const files = await settleFiles(harness, condition.skills, context.parentEnv, context.exec)
  const sandbox = await buildSandbox({
    files,
    condition,
    harness,
    dir: homeDir,
    parentEnv: context.parentEnv,
    shell: { bin, vars: { [EVALS_VARS.worktree]: cwd } },
  })
  const listed = session.listSkillsFirst
    ? await listSkills(harness, cwd, sandbox.env, context.exec)
    : null
  assertSawCondition(condition, listed)
  const started = context.now().getTime()
  const result = await context.exec(harness.command(request), {
    cwd,
    env: sandbox.env,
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
  }
}
