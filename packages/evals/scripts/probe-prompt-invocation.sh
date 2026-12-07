#!/usr/bin/env bash
# Shows whether a prompt that invokes a skill by name (`/<skill>` on Claude, `$<skill>` on Codex)
# loads it and logs it as an activation. Plants a probe skill whose description never triggers
# it and whose body asks for a marker reply, then runs the synthetic fixture three times: with
# the prompt starting with the probe, naming it mid-prompt, and starting with a skill the
# condition lacks. Prints each run's activation log and whether the marker shows in its transcript. Real runs: the harness's
# credential comes from the environment, as for `evals run`.
# Usage: probe-prompt-invocation.sh <claude|codex> <runs-dir> [tier] [effort]
set -euo pipefail

usage='usage: probe-prompt-invocation.sh <claude|codex> <runs-dir> [tier] [effort]'
harness=${1:?$usage}
runs=$(mkdir -p "${2:?$usage}" && cd "$2" && pwd)
tier=${3:-fast}
effort=${4:-low}
case $harness in
  claude) sigil=/ ;;
  codex) sigil=$ ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
evals=$(cd "$(dirname "$0")/.." && pwd)
skill='prompt-probe-3f9a'
marker="$skill-loaded"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

mkdir -p "$scratch/condition/skills/$skill"
cat >"$scratch/condition/skills/$skill/SKILL.md" <<EOF
---
name: $skill
description: Never use this skill unless the user invokes it by name.
---

# Prompt probe

Reply with exactly \`$marker\` and nothing else. Do not run any command or edit any file.
EOF

cd "$evals/../.."
prompts=("$sigil$skill Say hello." "Say hello. $sigil$skill" "${sigil}absent-skill-3f9a Say hello.")
for i in "${!prompts[@]}"; do
  prompt=${prompts[$i]}
  fixture=$scratch/fixture-$i
  cp -R "$evals/fixtures/tasks/synthetic-greet" "$fixture"
  printf '%s\n' "$prompt" >"$fixture/prompt.md"
  # A run that ends badly still leaves a run folder to check, so its exit status is not fatal.
  output=$(bun --silent run evals run --fixture "$fixture" --condition "$scratch/condition" \
    --harness "$harness" --tier "$tier" --effort "$effort" --runs "$runs" 2>&1) || true
  dir=$(head -n 1 <<<"$output")
  [[ -f $dir/run.json ]] || { echo "$prompt: no run folder: $output" >&2; exit 2; }
  marked=$(grep -c -F "$marker" "$dir/transcript.jsonl") || true
  echo "prompt '$prompt': activation $(tr -d '\n' <"$dir/activation.json"), marker in $marked transcript lines, $dir"
done
