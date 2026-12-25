import { EvalsError } from '../evals-error.ts'
import type { ExecResult } from '../exec.ts'
import type { AgentRequest, Harness, Probe } from '../harness.ts'
import {
  type ClaudeBuiltins,
  parseClaudeBuiltins,
  parseClaudeTranscript,
  reachedMaxTurns,
} from './claude-transcript.ts'

const SETTINGS_FILE = '.claude/settings.json'

const MODELS = { fast: 'claude-haiku-5-5', standard: 'claude-sonnet-5-5', deep: 'claude-opus-5-6' }

/** Built-in tools no run needs: sub-agents, scheduling, plan mode, worktrees, and claude.ai and app features. */
const DENIED_TOOLS = [
  'Agent',
  'ListAgents',
  'SendMessage',
  'Workflow',
  'Monitor',
  'RemoteTrigger',
  'ScheduleWakeup',
  'EnterPlanMode',
  'EnterWorktree',
  'ExitWorktree',
  'Artifact',
  'DesignSync',
  'ListMcpResourcesTool',
  'NotebookEdit',
  'PushNotification',
  'ReadMcpResourceTool',
  'ReportFindings',
  'SendFeedback',
  'SendToProject',
  'ShareOnboardingGuide',
]

/**
 * What a run's agent is given besides the condition: the settings the skills' agents work under.
 * The skills Claude Code bundles are off, so the condition's are the only ones. The prompt cache
 * lasts an hour, a sub-agent's too, so a tool call that outlasts five minutes doesn't cost the
 * whole context again, and the context compacts at 400K tokens. The rest keeps the context lean:
 * a denied tool leaves the model's context, as do the git and memory instructions, and the
 * background model calls whose output nobody reads are off.
 */
const RUN_SETTINGS = {
  disableBundledSkills: true,
  autoCompactEnabled: true,
  autoCompactWindow: 400_000,
  promptCacheTtl: '1h',
  subagentPromptCacheTtl: '1h',
  bashOutputMaxChars: 16_000,
  includeGitInstructions: false,
  autoMemoryEnabled: false,
  disableClaudeAiConnectors: true,
  syncClaudeAiSkills: false,
  syncClaudeAiPlugins: false,
  disableWorkflows: true,
  enableArtifact: false,
  permissions: { deny: DENIED_TOOLS },
  env: {
    CLAUDE_CODE_DISABLE_CRON: '1',
    CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
    CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '0',
    CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'false',
    CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_FEEDBACK_COMMAND: '1',
    MAX_MCP_OUTPUT_TOKENS: '10000',
  },
}

/**
 * A grader's settings: a run's, with the cache kept five minutes. A judgement is one prompt and
 * over in two turns, so an hour-long entry, written at a higher rate, is never read again.
 */
const GRADER_SETTINGS = { ...RUN_SETTINGS, promptCacheTtl: '5m', subagentPromptCacheTtl: '5m' }

/**
 * Formats Claude Code settings as `settings.json` holds them.
 *
 * @param settings - The settings.
 * @returns Indented JSON with a trailing newline.
 */
function settingsJson(settings: object): string {
  return `${JSON.stringify(settings, undefined, 2)}\n`
}

/**
 * Turns off what `disableBundledSkills` leaves on: each plugin through `enabledPlugins`, and
 * each skill that comes from no plugin, such as `design` and `doctor`, through `skillOverrides`.
 *
 * @param base - The run's or the grader's settings.
 * @param builtins - What Claude Code reported loading with only the base settings.
 * @returns The settings.
 */
function builtinsOffSettings(base: object, builtins: ClaudeBuiltins): object {
  return {
    ...base,
    enabledPlugins: Object.fromEntries(builtins.plugins.map((id) => [id, false])),
    skillOverrides: Object.fromEntries(builtins.skills.map((name) => [name, 'off'])),
  }
}

/**
 * The command line that runs a request through `claude -p`, which reads the prompt from standard input.
 *
 * @param request - The model and effort.
 * @returns The command.
 */
function command(request: AgentRequest): ReturnType<Harness['command']> {
  const { model, effort } = request
  return [
    'claude',
    '--print',
    '--model',
    model,
    '--effort',
    effort,
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--dangerously-skip-permissions',
    '--strict-mcp-config',
  ]
}

/**
 * A run that stops at its init event: without a login, the CLI prints it and stops before calling a model.
 */
const PROBE_COMMAND = [
  ...command({ prompt: '', model: MODELS.fast, effort: 'low' }),
  'Reply with OK.',
]

/**
 * Reads what an uncredentialed run of {@link PROBE_COMMAND} reported loading.
 *
 * @param result - The run's result.
 * @returns The skills and plugins its init event lists.
 * @throws EvalsError `command-failed` when the CLI printed no init event.
 */
function initBuiltins(result: ExecResult): ClaudeBuiltins {
  const builtins = parseClaudeBuiltins(result.stdout)
  if (builtins === undefined) {
    throw new EvalsError(
      'command-failed',
      `claude printed no init event (exit ${result.exitCode}): ${result.stderr.trim()}`,
    )
  }
  return builtins
}

/**
 * Asks Claude Code which plugins and skills it loads with only the base settings, and turns
 * each one off. `skillOverrides` goes by name, so it refuses a condition skill named like a builtin.
 *
 * @param base - The run's or the grader's settings, which the scratch HOME holds.
 * @param probe - Runs a command in a scratch HOME holding the base settings.
 * @param skills - The condition's skills.
 * @returns The fixed files, with the builtins off.
 * @throws EvalsError `command-failed` when the CLI prints no init event, `bad-condition` when a
 *   condition skill shares a builtin's name.
 */
async function settle(
  base: object,
  probe: Probe,
  skills: readonly string[],
): Promise<Readonly<Record<string, string>>> {
  const builtins = initBuiltins(await probe(PROBE_COMMAND))
  const shadowed = builtins.skills.filter((name) => skills.includes(name))
  if (shadowed.length > 0) {
    throw new EvalsError(
      'bad-condition',
      `turning off Claude Code’s builtin skills by name would turn off the condition’s: ${shadowed.join(', ')}`,
    )
  }
  return { [SETTINGS_FILE]: settingsJson(builtinsOffSettings(base, builtins)) }
}

/** Claude Code, driven through `claude -p`. */
export const claude: Harness = {
  name: 'claude',
  models: MODELS,
  home: {
    configVar: 'CLAUDE_CONFIG_DIR',
    configDir: '.claude',
    skillsDir: '.claude/skills',
    instructionsFile: '.claude/CLAUDE.md',
    files: { [SETTINGS_FILE]: settingsJson(RUN_SETTINGS) },
  },
  // Names these sessions in Claude Code's own records, apart from a person's and T3 Code's.
  env: { CLAUDE_CODE_ENTRYPOINT: 'claude-eval' },
  // A prompt starting `/<skill>` runs the skill as a slash command.
  skillMention: { sigil: '/', anywhere: false },
  // An init event lists skills from `.claude/skills` in the agent's folder and each folder up to
  // the repo's root, and slash commands from `.claude/commands` there (`scripts/probe-project-skills.sh`).
  projectSkillDirs: ['.claude/skills', '.claude/commands'],
  // A fresh config dir has no login: the keychain entry is keyed to the dir.
  credentialVars: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
  // The Bash tool runs commands from a snapshot of a login shell; this file is sourced after it.
  envFileVar: 'CLAUDE_ENV_FILE',
  settle: (probe, skills) => settle(RUN_SETTINGS, probe, skills),
  // The sandbox's settings already turn the builtins off, so the init event lists what the agent will see.
  skillsListing: { command: PROBE_COMMAND, parse: (result) => initBuiltins(result).skills },
  command,
  turnLimit: { flag: '--max-turns', reached: reachedMaxTurns },
  parseTranscript: parseClaudeTranscript,
}

/** Claude Code as a grader: the same CLI, under a grader's settings. */
export const claudeGrader: Harness = {
  ...claude,
  home: { ...claude.home, files: { [SETTINGS_FILE]: settingsJson(GRADER_SETTINGS) } },
  settle: (probe, skills) => settle(GRADER_SETTINGS, probe, skills),
}

/**
 * A lean grader's whole system prompt. A grader's input ends by asking for a file, whichever
 * harness reads it, and this one can only reply.
 */
const LEAN_SYSTEM_PROMPT =
  'You are a careful code reviewer with no tools. Where the request asks you to write a file, reply with exactly what the file would hold, and nothing else.'

/**
 * Makes a Claude grader answer in one model call, with no tools and a short system prompt. The
 * prompt cache stays on: an asked check gives each ask the same input.
 *
 * @param grader - A Claude grader, on whichever model.
 * @returns The grader, called leanly.
 */
export function leanAsker(grader: Harness): Harness {
  return {
    ...grader,
    command: (request) => [
      ...grader.command(request),
      '--tools',
      '',
      '--system-prompt',
      LEAN_SYSTEM_PROMPT,
    ],
  }
}

/**
 * Makes a Claude grader judge in {@link leanAsker}'s call with no prompt cache, since nothing
 * reads a judgement's input twice.
 *
 * @param grader - A Claude grader, on whichever model.
 * @returns The grader, called leanly.
 */
export function lean(grader: Harness): Harness {
  return { ...leanAsker(grader), env: { ...grader.env, DISABLE_PROMPT_CACHING: '1' } }
}
