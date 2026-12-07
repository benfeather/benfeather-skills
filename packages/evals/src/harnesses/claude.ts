import type { Harness } from '../harness.ts'
import { parseClaudeTranscript } from './claude-transcript.ts'

/**
 * Turns off the skills Claude Code bundles, so the condition's are the only ones, and every
 * MCP server, including any a wrapper script passes with `--mcp-config`.
 */
const SETTINGS = `${JSON.stringify({ disableBundledSkills: true, allowedMcpServers: [] }, undefined, 2)}\n`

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
