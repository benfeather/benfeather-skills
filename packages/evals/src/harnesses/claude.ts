import type { Harness } from '../harness.ts'
import { parseClaudeTranscript } from './claude-transcript.ts'

/** Turns off the skills Claude Code bundles, so the condition's are the only ones. */
const SETTINGS = `${JSON.stringify({ disableBundledSkills: true }, undefined, 2)}\n`

/** Claude Code, driven through `claude -p`. */
export const claude: Harness = {
  name: 'claude',
  models: { fast: 'claude-haiku-5-5', standard: 'claude-sonnet-5-5', deep: 'claude-opus-5-5' },
  home: {
    configVar: 'CLAUDE_CONFIG_DIR',
    configDir: '.claude',
    skillsDir: '.claude/skills',
    instructionsFile: '.claude/CLAUDE.md',
    files: { '.claude/settings.json': SETTINGS },
  },
  // A fresh config dir has no login: the keychain entry is keyed to the dir.
  credentialVars: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
  // The Bash tool runs commands from a snapshot of a login shell; this file is sourced after it.
  envFileVar: 'CLAUDE_ENV_FILE',
  command: ({ prompt, model, effort }) => [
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
  ],
  parseTranscript: parseClaudeTranscript,
}
