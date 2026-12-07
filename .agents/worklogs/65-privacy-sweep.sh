#!/usr/bin/env bash
# Sweeps a repository's whole history (every blob, every commit message, every identity) for
# private paths, hostnames, tokens and personal data.
# Usage: 65-privacy-sweep.sh <repo> <terms-file> [<range>]
# <terms-file> holds the private terms (hostnames, names, domains), one regex a line; it is kept out
# of the repository, since naming them here would publish them.
# Prints each hit once as `<where>: <match>`; exits 1 when there are hits.
set -euo pipefail

repo=${1:?usage: 65-privacy-sweep.sh <repo> <terms-file> [<range>]}
terms=$(paste -sd'|' "${2:?usage: 65-privacy-sweep.sh <repo> <terms-file> [<range>]}")
range=${3:---all}
cd "$repo"

pattern="$terms"'|/Users/[^/ ]+|/home/[^/ ]+|Dotfiles|\b(?:\d{1,3}\.){3}\d{1,3}\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}|ghp_[A-Za-z0-9]+|gho_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9-]{16,}|AKIA[A-Z0-9]{12,}|xox[abp]-|BEGIN [A-Z ]*PRIVATE KEY|age1[a-z0-9]{20,}|AGE-SECRET|[Pp]assword|[Ss]ecret|[Tt]oken[=:]|Bearer |/nix/store/[a-z0-9]{32}'

hits=0
while read -r sha path; do
  out=$(git cat-file -p "$sha" | rg -o -n -P "$pattern" || true)
  if [[ -n $out ]]; then
    hits=1
    while IFS= read -r line; do printf 'blob %s: %s\n' "$path" "$line"; done <<<"$out"
  fi
done < <(git rev-list --objects "$range" | awk 'NF == 2' | while read -r sha path; do
  [[ $(git cat-file -t "$sha") == blob ]] && printf '%s %s\n' "$sha" "$path"
done)

msgs=$(git log --format='%h %B' "$range" | rg -o -P "^[0-9a-f]{7,}|$pattern" || true)
msg_hits=$(awk '/^[0-9a-f]{7,}$/ { c = $0; next } { print "msg " c ": " $0 }' <<<"$msgs")
if [[ -n $msg_hits ]]; then
  hits=1
  printf '%s\n' "$msg_hits"
fi

git log --format='ident %ae %ce' "$range" | sort -u

exit "$hits"
