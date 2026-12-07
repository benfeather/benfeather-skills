#!/usr/bin/env bash
# Shows that a run strips a fixture repo's own skills before the agent starts, on each real CLI,
# without a model call: builds a fixture whose repo ships a skill in each folder any harness loads
# skills from (and one below the root), runs it through `evals run` under `none` with an invalid
# API key, so the CLI stops at the API's refusal, then prints each run.json's visibleSkills and
# strippedSkillDirs and whether its diff deletes anything. Exits 1 unless every run saw no skill,
# stripped all five folders and deleted nothing.
# Usage: probe-repo-skills.sh <runs-dir> [claude|codex]...
set -euo pipefail

runs=$(mkdir -p "${1:?usage: probe-repo-skills.sh <runs-dir> [claude|codex]...}" && cd "$1" && pwd)
shift
harnesses=("$@")
[[ $# -gt 0 ]] || harnesses=(claude codex)
evals=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fixture=$work/repo-skills
repo=$fixture/repo
mkdir -p "$repo"
skill() { mkdir -p "$repo/$1/$2" && printf -- '---\nname: %s\ndescription: A repo skill.\n---\n' "$2" >"$repo/$1/$2/SKILL.md"; }
skill .claude/skills repo-claude
skill .agents/skills repo-agents
skill .codex/skills repo-codex
skill app/.claude/skills repo-nested
mkdir -p "$repo/.claude/commands" && printf 'A repo command.\n' >"$repo/.claude/commands/repo-command.md"
printf '#!/bin/sh\necho "Hello, world!"\n' >"$repo/greet.sh"
git -C "$repo" init --quiet
git -C "$repo" add --all
git -C "$repo" -c user.name=probe -c user.email=probe@example.invalid -c commit.gpgsign=false \
  commit --quiet -m 'Add greet.sh and repo skills'
commit=$(git -C "$repo" rev-parse HEAD)
printf '{"repo": "repo", "commit": "%s", "checks": [], "keep": {"baseline": "none", "margin": 0.2}}\n' \
  "$commit" >"$fixture/fixture.json"
printf 'Make greet.sh greet by name.\n' >"$fixture/prompt.md"
printf 'Prefer the correct change.\n' >"$fixture/rubric.md"

cd "$evals/../.."
status=0
for harness in "${harnesses[@]}"; do
  output=$(env -u CLAUDE_CODE_OAUTH_TOKEN -u CODEX_ACCESS_TOKEN \
    ANTHROPIC_API_KEY=invalid-key-for-probe CODEX_API_KEY=invalid-key-for-probe \
    bun --silent run evals run --fixture "$fixture" --condition none \
    --harness "$harness" --tier fast --effort low --runs "$runs" 2>&1) || true
  dir=$(head -n 1 <<<"$output")
  if [[ -f $dir/run.json ]]; then
    python3 -I -c 'import json,sys
r=json.load(open(sys.argv[1])); deletes="deleted file" in open(sys.argv[2]).read()
ok=r["visibleSkills"]==[] and len(r["strippedSkillDirs"])==5 and not deletes
print(sys.argv[3], "none: visibleSkills", r["visibleSkills"], "| strippedSkillDirs", r["strippedSkillDirs"],
  "| diff deletes", deletes, "|", "ok" if ok else "FAIL")
sys.exit(0 if ok else 1)' "$dir/run.json" "$dir/diff.patch" "$harness" || status=1
  else
    echo "$harness none: no run folder: $output"
    status=1
  fi
done
exit "$status"
