import { EvalsError } from '../evals-error.ts'
import type { AgentRequest, Harness, Probe } from '../harness.ts'
import {
  type ClaudeBuiltins,
  parseClaudeBuiltins,
  parseClaudeTranscript,
} from './claude-transcript.ts'

const SETTINGS_FILE = '.claude/settings.json'

const MODELS = { fast: 'claude-haiku-5-5', standard: 'claude-sonnet-5-5', deep: 'claude-opus-5-5' }

/** Turns off the skills Claude Code bundles, so the condition's are the only ones. */
const BASE_SETTINGS = { disableBundledSkills: true }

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
 * The command line that runs a request through `claude -p`.
 *
 * @param request - The prompt, model and effort.
 * @returns The command.
 */
function command(request: AgentRequest): readonly string[] {
  const { prompt, model, effort } = request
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
    '--',
    prompt,
  ]
}

/**
 * Asks Claude Code which plugins and skills it loads with only the base settings, and turns
 * each one off. Without a login the CLI prints its init event and stops before calling a model.
 * `skillOverrides` goes by name, so it refuses a condition skill named like a builtin.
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
  const result = await probe(
    command({ prompt: 'Reply with OK.', model: MODELS.fast, effort: 'low' }),
  )
  const builtins = parseClaudeBuiltins(result.stdout)
  if (builtins === undefined) {
    throw new EvalsError(
      'command-failed',
      `claude printed no init event (exit ${result.exitCode}): ${result.stderr.trim()}`,
    )
  }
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
  // A fresh config dir has no login: the keychain entry is keyed to the dir.
  credentialVars: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
  // The Bash tool runs commands from a snapshot of a login shell; this file is sourced after it.
  envFileVar: 'CLAUDE_ENV_FILE',
  settle,
  command,
  parseTranscript: parseClaudeTranscript,
}
