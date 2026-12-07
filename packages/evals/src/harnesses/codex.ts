import type { Harness } from '../harness.ts'
import { parseCodexTranscript } from './codex-transcript.ts'

/** Turns off the skills Codex bundles, so the condition's are the only ones. */
const CONFIG_TOML = `check_for_update_on_startup = false

[skills.bundled]
enabled = false
`

/** The Codex CLI, driven through `codex exec`. */
export const codex: Harness = {
  name: 'codex',
  models: { fast: 'gpt-6-luna', standard: 'gpt-6.1-terra', deep: 'gpt-6.2-sol' },
  home: {
    configVar: 'CODEX_HOME',
    configDir: '.codex',
    // Codex reads `$HOME/.agents/skills` whatever CODEX_HOME says; `$CODEX_HOME/skills` is deprecated.
    skillsDir: '.agents/skills',
    instructionsFile: '.codex/AGENTS.md',
    files: { '.codex/config.toml': CONFIG_TOML },
  },
  // A ChatGPT login lives only in `$CODEX_HOME/auth.json`, which a sandbox never holds, and
  // CODEX_ACCESS_TOKEN takes a personal access token or agent identity JWT, not its session token.
  credentialVars: ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
  command: ({ prompt, model, effort }) => [
    'codex',
    'exec',
    '--json',
    '--ephemeral',
    '--model',
    model,
    '--config',
    `model_reasoning_effort="${effort}"`,
    '--dangerously-bypass-approvals-and-sandbox',
    '--',
    prompt,
  ],
  parseTranscript: (text) => parseCodexTranscript(text),
}
