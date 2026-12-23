#!/usr/bin/env bash
# Says whether this machine can run and grade eval fixtures: a line for each thing a run needs, then
# a verdict. Exits 1 naming each required thing the machine lacks. An optional one is marked
# `cannot`, with the runs that need it, and fails nothing. Prints where a credential comes from and
# never its value, which it doesn't try. Asks Codex for one word, to learn whether its login may use
# the grader's model.
# Usage: doctor.sh
set -euo pipefail

root=$(cd "$(dirname "$0")/../../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# The fixtures that live in the pests-included repo, and those whose work or checks run Godot.
pests_fixtures='dev-menu-tickets route-query-research even-resort-clock'
godot_fixtures='route-query-research even-resort-clock'

missing=''
row() { printf '%-8s %-14s %s\n' "$1" "$2" "$3"; }
lacks() {
  row missing "$1" "$2"
  missing="$missing${missing:+, }$1"
}
cannot() { row cannot "$1" "$2. Cannot run: $3"; }
has() { command -v "$1" >/dev/null 2>&1; }

# The main checkout, which is this one unless this is a linked worktree.
main=''
if has git; then main=$(git -C "$root" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p') || true; fi
main=${main:-$root}

# Whether the .env file $1 gives the variable $2 a value.
sets() {
  [[ -f $1 ]] && grep -Eq "^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=[[:space:]]*[\"']?[^\"'[:space:]#]" "$1"
}

check_credential() {
  local name hint=''
  for name in CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY; do
    if [[ -n ${!name:-} ]]; then
      row ok credential "$name, from the environment"
      return
    elif sets "$root/.env" "$name"; then
      row ok credential "$name, from .env: start runs in $root, since Bun reads the .env where it starts"
      return
    elif [[ -z $hint ]] && sets "$main/.env" "$name"; then
      hint=". The main checkout's has $name: ln -s '$main/.env' '$root/.env'"
    fi
  done
  lacks credential "neither CLAUDE_CODE_OAUTH_TOKEN (claude setup-token) nor ANTHROPIC_API_KEY is in the environment or $root/.env$hint"
}

check_programs() {
  local program
  for program in git jq python3 claude; do
    if ! has "$program"; then
      lacks "$program" 'not on PATH'
    elif "$program" --version >"$tmp/version" 2>&1; then
      row ok "$program" "$(sed -n 1p "$tmp/version")"
    else
      lacks "$program" "its --version fails: $(sed -n 1p "$tmp/version")"
    fi
  done
}

# Enters the dev shell once, leaving in $tmp/shell a line for each thing found there.
check_dev_shell() {
  : >"$tmp/shell"
  if ! has nix; then
    lacks nix 'not on PATH, so there is no dev shell'
    return
  fi
  # shellcheck disable=SC2016 # the dev shell expands it, not this script
  if nix develop "$root" --command sh -c '
    echo "bun $(bun --version)"
    echo "godot $(godot --version)"
    if unshare --map-current-user --net true; then echo "userns yes"; fi
  ' >"$tmp/shell" 2>"$tmp/error"; then
    row ok nix "$(nix --version), and the dev shell starts"
  else
    lacks dev-shell "nix develop fails: $(tail -n 1 "$tmp/error")"
  fi
}
in_shell() { sed -n "s/^$1 //p" "$tmp/shell"; }

check_bun() {
  local pinned on_path='none'
  pinned=$(sed -n 's/.*"packageManager": "bun@\([^"]*\)".*/\1/p' "$root/package.json")
  if has bun; then on_path=$(bun --version); fi
  if [[ $on_path == "$pinned" ]]; then
    row ok bun "$pinned"
  elif [[ $(in_shell bun) == "$pinned" ]]; then
    row ok bun "$pinned in the dev shell (on PATH: $on_path): start runs with nix develop --command"
  else
    lacks bun "package.json pins $pinned (on PATH: $on_path)"
  fi
}

check_install() {
  if [[ -d $root/packages/evals/node_modules/zod ]]; then
    row ok install 'bun install has run'
  else
    lacks install "run bun install --frozen-lockfile --ignore-scripts in $root"
  fi
}

check_codex() {
  local model reason gated='any fixture with --harness codex, and grading by Codex'
  model=$(sed -n "s/.*standard: '\([^']*\)'.*/\1/p" "$root/packages/evals/src/harnesses/codex.ts")
  if ! has codex; then
    cannot codex 'Not on PATH' "$gated"
    return
  fi
  # Not every macOS has timeout
  local limit=(env)
  if has timeout; then limit=(timeout 90); fi
  if (cd "$tmp" && "${limit[@]}" codex exec --json --ephemeral --skip-git-repo-check --sandbox read-only \
    --model "$model" -- 'Reply with the word ok.') </dev/null >"$tmp/codex" 2>&1; then
    row ok codex "$(codex --version), and its login may use $model"
  else
    # An error may quote part of a key
    reason=$(sed -n 's/.*"message":"\([^"]*\)".*/\1/p' "$tmp/codex" | sed 's/sk-[^ ]*/<key>/g; s/\.$//' | tail -n 1)
    cannot codex "$(codex --version): ${reason:-codex exec failed without a message}" "$gated"
  fi
}

check_godot() {
  local version
  version=$(in_shell godot)
  if [[ -n $version ]]; then
    row ok godot "$version, in the dev shell"
  else
    cannot godot 'The dev shell has none' "$godot_fixtures"
  fi
}

check_namespaces() {
  if [[ $(uname -s) == Darwin ]]; then
    row n/a namespaces 'Linux only: godot-cli keeps Godot off the network with sandbox-exec here'
  elif [[ -n $(in_shell userns) ]]; then
    row ok namespaces 'unshare makes an unprivileged user and network namespace'
  else
    cannot namespaces 'unshare cannot make an unprivileged one (on Ubuntu: sysctl kernel.apparmor_restrict_unprivileged_userns=0)' "$godot_fixtures"
  fi
}

check_pests() {
  local pests name absent='' unbuilt=''
  pests=$(dirname "$main")/pests-included
  if [[ ! -d $pests ]]; then
    cannot pests-included "No checkout at $pests" "$pests_fixtures"
    return
  fi
  for name in $pests_fixtures; do
    if [[ ! -f $pests/.evals/$name/fixture.json ]]; then
      absent="$absent $name"
    elif [[ ! -d $pests/.evals/$name/repo.git ]]; then
      unbuilt="$unbuilt $name"
    fi
  done
  if [[ -n $absent ]]; then cannot pests-included "The branch checked out at $pests lacks fixtures" "${absent# }"; fi
  if [[ -n $unbuilt ]]; then cannot pests-included "No repo.git until $pests/.evals/scripts/make-repo.sh <fixture>" "${unbuilt# }"; fi
  if [[ -z $absent$unbuilt ]]; then row ok pests-included "$pests, its fixtures built"; fi
}

check_credential
check_programs
check_dev_shell
check_bun
check_install
check_codex
check_godot
check_namespaces
check_pests

if [[ -n $missing ]]; then
  echo "doctor: failed, missing $missing"
  exit 1
fi
echo 'doctor: passed'
