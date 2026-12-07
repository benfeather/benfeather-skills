#!/usr/bin/env bash
# Shows which skills Claude Code lists in its init event, by frontmatter: a plain skill, one with
# `paths`, one with `disable-model-invocation`, one with both, and a `<source>:<name>` one with
# `paths`, in a repo with and without a file the `paths` globs match. Runs with an invalid API key,
# so the CLI prints its init event and stops without a model call. Everything lives in a temp folder.
set -euo pipefail

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
config="$root/config"

skill() {
  mkdir -p "$config/skills/$1"
  printf -- '---\nname: %s\ndescription: Probe skill %s.\n%s---\n\nBody.\n' "$1" "$1" "$2" \
    >"$config/skills/$1/SKILL.md"
}
skill plain ''
skill with-paths $'paths: ["**/*.ts"]\n'
skill no-model $'disable-model-invocation: true\n'
skill paths-and-no-model $'paths: ["**/*.ts"]\ndisable-model-invocation: true\n'
skill 'src:with-paths' $'paths: ["**/*.ts"]\n'
printf '{ "disableBundledSkills": true }\n' >"$config/settings.json"

init_skills() {
  (cd "$1" && env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$config" \
    ANTHROPIC_API_KEY=invalid-key-for-probe claude --print --model claude-haiku-5-5 \
    --output-format stream-json --verbose --no-session-persistence --strict-mcp-config \
    -- 'Reply with OK.' 2>/dev/null || true) |
    python3 -I -c 'import json,sys
for l in sys.stdin:
  e=json.loads(l)
  if e.get("subtype")=="init": print(sorted(e["skills"])); break'
}

claude --version
mkdir -p "$root/empty" "$root/ts"
git -C "$root/ts" init --quiet
printf 'export const x = 1\n' >"$root/ts/index.ts"
echo "repo without .ts: $(init_skills "$root/empty")"
echo "repo with .ts:    $(init_skills "$root/ts")"
