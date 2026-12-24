import { EvalsError } from '../evals-error.ts'
import type { ExecResult } from '../exec.ts'
import type { AgentRequest, Harness, Probe } from '../harness.ts'
import {
  type ClaudeBuiltins,
  parseClaudeBuiltins,
  parseClaudeTranscript,
} from './claude-transcript.ts'

const SETTINGS_FILE = '.claude/settings.json'

const MODELS = { fast: 'claude-haiku-5-5', standard: 'claude-sonnet-5-5', deep: 'claude-opus-5-6' }

/**
 * Turns off the skills Claude Code bundles, so the condition's are the only ones, and keeps the
 * prompt cache for five minutes: a run or a judgement is over before an hour-long entry, written at
 * a higher rate, is read again.
 */
const BASE_SETTINGS = { disableBundledSkills: true, promptCacheTtl: '5m' }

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
 * @param builtins - What Claude Code reported loading with only the base settings.
 * @returns The settings.
 */
function builtinsOffSettings(builtins: ClaudeBuiltins): object {
  return {
    ...BASE_SETTINGS,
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
 * @param probe - Runs a command in a scratch HOME holding the base settings.
 * @param skills - The condition's skills.
 * @returns The fixed files, with the builtins off.
 * @throws EvalsError `command-failed` when the CLI prints no init event, `bad-condition` when a
 *   condition skill shares a builtin's name.
 */
async function settle(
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
  return { [SETTINGS_FILE]: settingsJson(builtinsOffSettings(builtins)) }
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
    files: { [SETTINGS_FILE]: settingsJson(BASE_SETTINGS) },
  },
  // A prompt starting `/<skill>` runs the skill as a slash command.
  skillMention: { sigil: '/', anywhere: false },
  // An init event lists skills from `.claude/skills` in the agent's folder and each folder up to
  // the repo's root, and slash commands from `.claude/commands` there (`scripts/probe-project-skills.sh`).
  projectSkillDirs: ['.claude/skills', '.claude/commands'],
  // A fresh config dir has no login: the keychain entry is keyed to the dir.
  credentialVars: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
  // The Bash tool runs commands from a snapshot of a login shell; this file is sourced after it.
  envFileVar: 'CLAUDE_ENV_FILE',
  settle,
  // The sandbox's settings already turn the builtins off, so the init event lists what the agent will see.
  skillsListing: { command: PROBE_COMMAND, parse: (result) => initBuiltins(result).skills },
  command,
  parseTranscript: parseClaudeTranscript,
}
