#!/usr/bin/env bash
# Shows which repo folders each installed CLI loads skills from, without a model call: builds a git
# repo with one uniquely named skill in each candidate folder (at the root and under `sub/`), then
# asks each CLI what it loads there, from the root and from `sub/`. Claude runs with no credential
# in a scratch config dir, so it prints its init event and stops; Codex answers its app server's
# `skills/list`. Each line names the CLI, the folder it ran in, and the candidates it loaded; for
# Claude, `(command)` marks one its init event lists as a slash command but not as a skill.
# Usage: probe-project-skills.sh [claude|codex]...
set -euo pipefail

harnesses=("$@")
[[ $# -gt 0 ]] || harnesses=(claude codex)
evals=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

candidates=(.claude/skills .claude/commands .agents/skills .codex/skills .cursor/skills
  .github/skills .gemini/skills .opencode/skills skills)
repo=$work/repo
mkdir -p "$repo/sub"
for prefix in "" sub/; do
  for candidate in "${candidates[@]}"; do
    name="probe$(tr -c 'a-z0-9\n' - <<<"-$prefix$candidate" | tr -s -)"
    name=${name%-}
    dir=$repo/$prefix$candidate
    mkdir -p "$dir/$name"
    printf -- '---\nname: %s\ndescription: Probe skill in %s.\n---\nProbe.\n' \
      "$name" "$prefix$candidate" >"$dir/$name/SKILL.md"
    [[ $candidate != .claude/commands ]] || \
      printf -- '---\ndescription: Probe command in %s.\n---\nProbe.\n' "$prefix$candidate" >"$dir/$name.md"
  done
done
git -C "$repo" init --quiet
git -C "$repo" add --all
git -C "$repo" -c user.name=probe -c user.email=probe@example.invalid commit --quiet -m probe

# Prints the probe skills in a list of names, one per line.
only_probes() { grep '^probe' | sort | tr '\n' ' '; }

claude_skills() {
  local home=$work/claude-home
  rm -rf "$home" && mkdir -p "$home/.claude"
  printf '{"disableBundledSkills": true}\n' >"$home/.claude/settings.json"
  (cd "$1" && env -i PATH="$PATH" HOME="$home" CLAUDE_CONFIG_DIR="$home/.claude" \
    claude --print --model claude-haiku-5-5 --output-format stream-json --verbose \
    --no-session-persistence --strict-mcp-config -- 'Reply with OK.' 2>/dev/null) |
    python3 -I -c 'import json,sys
for line in sys.stdin:
  e=json.loads(line)
  if e.get("subtype")=="init":
    skills=e.get("skills",[])
    print("\n".join(skills+[c+"(command)" for c in e.get("slash_commands",[]) if c not in skills])); break'
}

codex_skills() {
  local home=$work/codex-home
  rm -rf "$home" && mkdir -p "$home"
  local requests='{"id":1,"method":"initialize","params":{"clientInfo":{"name":"probe","title":null,"version":"0"},"capabilities":null}}
{"method":"initialized"}
{"id":2,"method":"skills/list","params":{}}'
  local fifo=$work/in
  rm -f "$fifo" && mkfifo "$fifo"
  # shellcheck disable=SC2094 # the FIFO holds codex's stdin open until sed has read its reply
  (cd "$1" && env -i PATH="$PATH" HOME="$work/codex-user" CODEX_HOME="$home" codex app-server <"$fifo" 2>/dev/null |
    { printf '%s\n' "$requests" >&3; sed -n '/^{"id":2,/{p;q;}'; } 3>"$fifo") |
    python3 -I -c 'import json,sys
r=json.load(sys.stdin)
print("\n".join(s["name"] for d in r["result"]["data"] for s in d["skills"] if s["enabled"]))'
}

for harness in "${harnesses[@]}"; do
  for cwd in . sub; do
    echo "$harness in $cwd: $("${harness}_skills" "$repo/$cwd" | only_probes)"
  done
done
echo "candidates: ${candidates[*]} (each also under sub/); evals package: $evals"
