import type { Harness } from '../harness.ts'
import { codexSkillsListing } from './codex-skills.ts'
import { parseCodexTranscript } from './codex-transcript.ts'

/**
 * Turns off the skills Codex bundles, so the condition's are the only ones, and keeps the login
 * in `auth.json`: a keyring store deletes that file after saving, which would orphan the link.
 */
const CONFIG_TOML = `check_for_update_on_startup = false
cli_auth_credentials_store = "file"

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
  // `$<skill>` anywhere in the prompt loads the skill (`scripts/probe-prompt-invocation.sh`).
  skillMention: { sigil: '$', anywhere: true },
  // `skills/list` in a repo's folder lists skills from these in it and each folder up to the
  // repo's root (`scripts/probe-project-skills.sh`).
  projectSkillDirs: ['.agents/skills', '.codex/skills'],
  // CODEX_ACCESS_TOKEN takes a personal access token or agent identity JWT, not a ChatGPT
  // session token, so a ChatGPT login comes in as `auth.json`. Codex saves a refresh by
  // renaming a temp file over the link's resolved target, so the link survives
  // (`scripts/probe-auth-link.sh`).
  credentialVars: ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
  loginFile: 'auth.json',
  // `codex exec --json` doesn't name the skills it loads.
  skillsListing: codexSkillsListing,
  // Without a prompt argument, `codex exec` reads the prompt from standard input.
  command: ({ model, effort }) => [
    'codex',
    'exec',
    '--json',
    '--ephemeral',
    '--model',
    model,
    '--config',
    `model_reasoning_effort="${effort}"`,
    '--dangerously-bypass-approvals-and-sandbox',
  ],
  parseTranscript: (text) => parseCodexTranscript(text),
}
