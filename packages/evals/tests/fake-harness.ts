import type { Harness } from '../src/harness.ts'
import { parseJsonLines, EMPTY_TRANSCRIPT } from '../src/transcript.ts'

/**
 * A harness whose agent is a shell script: it reads the condition's skill, edits the repo,
 * and prints one JSON line per command it ran, plus one recording its HOME and one holding,
 * base64-encoded, what it could see of its environment and its clone, its files and status included.
 */
const AGENT = `
set -eu
cat "$HOME/.agents/skills/shell-style/SKILL.md" >/dev/null
printf '{"tool":"sh","text":"cat %s/.agents/skills/shell-style/SKILL.md"}\\n' "$HOME"
printf '#!/bin/sh\\necho "Hello, \${1:-world}!"\\n' > greet.sh
printf '{"tool":"env","text":"%s"}\\n' "$HOME"
seen=$({ env; git remote -v; git reflog; git config --list --local; git status --porcelain; find . -path ./.git -prune -o -type f -print; command -v gh || true; } | base64 | tr -d '\\n')
printf '{"tool":"probe","text":"%s"}\\n' "$seen"
echo "model=$1 effort=$2" >&2
`

/** A prompt past the 128 KB Linux allows one argument, with an edge of white space and wide characters. */
export const LARGE_PROMPT = `\n${'Fix “greet.sh”. 日本\r\n'.repeat(10_000)}  \n`

/** The fake agent's harness: Codex's layout, a script for a CLI, and its JSON lines for a transcript. */
export const fakeHarness: Harness = {
  name: 'fake',
  models: { fast: 'fake-fast', standard: 'fake-standard', deep: 'fake-deep' },
  home: {
    configVar: 'FAKE_HOME',
    configDir: '.fake',
    skillsDir: '.agents/skills',
    instructionsFile: '.fake/AGENTS.md',
    files: {},
  },
  skillMention: { sigil: '/', anywhere: false },
  projectSkillDirs: [],
  credentialVars: ['FAKE_TOKEN'],
  command: ({ model, effort }) => ['sh', '-c', AGENT, 'fake', model, effort],
  parseTranscript: (text) => {
    const toolCalls = parseJsonLines(text).filter(
      (line): line is { tool: string; text: string } => typeof line === 'object' && line !== null,
    )
    return { ...EMPTY_TRANSCRIPT, completed: true, turns: toolCalls.length, toolCalls }
  },
}

/**
 * The fake harness with a script for its agent, whose output isn't read as a transcript.
 *
 * @param script - The script.
 * @param args - Its arguments.
 * @returns The harness.
 */
export function running(script: string, args: readonly string[] = []): Harness {
  return {
    ...fakeHarness,
    command: () => ['sh', '-c', script, 'agent', ...args],
    parseTranscript: () => EMPTY_TRANSCRIPT,
  }
}

/**
 * The fake harness with an agent that spends its turns until told to stop: it prints a line per
 * turn, and fails with a last line saying so when its limit ends it.
 *
 * @param needs - How many turns it takes to finish.
 * @returns The harness.
 */
export function takingTurns(needs: number): Harness {
  const script = `
    limit=\${2:-${needs}}
    for turn in $(seq ${needs}); do
      [ "$turn" -le "$limit" ] || { echo '"out of turns"'; exit 1; }
      echo "{\\"tool\\":\\"sh\\",\\"text\\":\\"turn $turn\\"}"
    done`
  return {
    ...fakeHarness,
    command: () => ['sh', '-c', script, 'agent'],
    turnLimit: { flag: '--turns', reached: (text) => text.includes('out of turns') },
  }
}
