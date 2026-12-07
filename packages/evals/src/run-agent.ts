import { type Activation, activationLog, invokedSkills } from './activation-log.ts'
import { buildSandbox, settleFiles } from './build-sandbox.ts'
import { EvalsError } from './evals-error.ts'
import { EVALS_VARS } from './evals-vars.ts'
import type { Exec, ExecResult } from './exec.ts'
import type { AgentRequest, Harness, SkillsListing } from './harness.ts'
import type { Condition } from './load-condition.ts'
import type { Transcript } from './transcript.ts'

/** How long an agent may run before it is killed and the run recorded as it stands. */
const AGENT_TIMEOUT_MS = 30 * 60 * 1000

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
 * Runs a harness's skills listing where the agent will run.
 *
 * @param listing - The listing.
 * @param run - Runs a command in the agent's folder and environment.
 * @returns The skills it lists.
 * @throws EvalsError `command-failed` when the command fails.
 */
async function listSkills(
  listing: SkillsListing,
  run: (command: readonly string[]) => Promise<ExecResult>,
): Promise<readonly string[]> {
  const result = await run(listing.command)
  if (result.exitCode !== 0) {
    throw new EvalsError(
      'command-failed',
      `${listing.command.join(' ')} exited ${result.exitCode}: ${result.stderr.trim()}`,
    )
  }
  return listing.parse(result.stdout)
}

/**
 * Runs one headless agent session in a sandbox HOME built from the condition, with what the
 * harness switches on by default switched off, then reads its transcript and which skill files
 * it opened, the prompt's invoked skills among them.
 *
 * @param session - Harness, condition, request and folders.
 * @param context - Commands, clock and parent environment.
 * @returns What happened; a failing agent is an outcome, not an error.
 * @throws EvalsError `no-credential` when the parent has no credential for the harness,
 * `bad-condition` when its settle probe can't isolate the condition, or `command-failed` when its
 * settle probe or skills listing fails.
 */
export async function runAgent(
  session: AgentSession,
  context: AgentContext,
): Promise<AgentOutcome> {
  const { harness, condition, request, cwd, bin, homeDir } = session
  const files = await settleFiles(harness, condition.skills, context.parentEnv, context.exec)
  const sandbox = await buildSandbox({
    files,
    condition,
    harness,
    dir: homeDir,
    parentEnv: context.parentEnv,
    shell: { bin, vars: { [EVALS_VARS.worktree]: cwd } },
  })
  const listed =
    harness.skillsListing === undefined
      ? null
      : await listSkills(harness.skillsListing, (command) =>
          context.exec(command, { cwd, env: sandbox.env, timeoutMs: LISTING_TIMEOUT_MS }),
        )
  const started = context.now().getTime()
  const result = await context.exec(harness.command(request), {
    cwd,
    env: sandbox.env,
    timeoutMs: AGENT_TIMEOUT_MS,
  })
  const durationMs = context.now().getTime() - started
  const { toolCalls, ...transcript } = harness.parseTranscript(result.stdout, sandbox.skillsRoot)
  const activation = activationLog(
    toolCalls,
    { home: sandbox.home, skillsDir: harness.home.skillsDir },
    invokedSkills(request.prompt, harness.skillMention, condition.skills),
  )
  return {
    result,
    durationMs,
    transcript: { ...transcript, visibleSkills: listed ?? transcript.visibleSkills },
    activation,
  }
}
