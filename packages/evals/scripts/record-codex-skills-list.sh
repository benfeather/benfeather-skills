#!/usr/bin/env bash
# Records tests/transcripts/codex-skills-list.json: the skills/list reply codexSkillsListing gets
# from the installed Codex for a HOME holding three skills: one whose description holds a colon,
# a `<source>:<name>` one with `paths` and `disable-model-invocation`, and one whose
# agents/openai.yaml turns off implicit invocation. The temp HOME is written as /sandbox/home.
# Needs no credential and makes no model call.
set -euo pipefail

evals=$(cd "$(dirname "$0")/.." && pwd)
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
home=$(cd "$root" && pwd -P)
skills="$home/.agents/skills"
mkdir -p "$home/.codex" "$skills/shell-style" "$skills/src:with-paths" "$skills/user-only/agents" "$home/repo"
printf '[skills.bundled]\nenabled = false\n' >"$home/.codex/config.toml"
printf -- '---\nname: shell-style\ndescription: "Shell style: POSIX sh only."\n---\nBody\n' \
  >"$skills/shell-style/SKILL.md"
printf -- '---\nname: "src:with-paths"\ndescription: TypeScript rules.\npaths: ["**/*.ts"]\ndisable-model-invocation: true\n---\nBody\n' \
  >"$skills/src:with-paths/SKILL.md"
printf -- '---\nname: user-only\ndescription: Only when asked.\n---\nBody\n' >"$skills/user-only/SKILL.md"
printf 'policy:\n  allow_implicit_invocation: false\n' >"$skills/user-only/agents/openai.yaml"

codex --version >&2
(cd "$home/repo" && env -i PATH="$PATH" HOME="$home" CODEX_HOME="$home/.codex" \
  bun -e "
    const { codexSkillsListing } = await import('$evals/src/harnesses/codex-skills.ts')
    const { spawnExec } = await import('$evals/src/exec.ts')
    const result = await spawnExec(codexSkillsListing.command, { timeoutMs: 60000 })
    if (result.exitCode !== 0) throw new Error(result.stderr)
    process.stdout.write(result.stdout)
  ") | sed -e "s|$home|/sandbox/home|g" -e "s|/private/sandbox|/sandbox|g" \
  >"$evals/tests/transcripts/codex-skills-list.json"
