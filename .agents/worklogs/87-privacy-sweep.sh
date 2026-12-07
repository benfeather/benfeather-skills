#!/usr/bin/env bash
# Sweeps a repository's whole history for private paths, hostnames, tokens and personal data:
# every blob, every path, every commit message, every identity (name and email) and every ref name.
# Usage: 87-privacy-sweep.sh <repo> <terms-file> [<range>]
# <terms-file> holds the private terms (hostnames, names, domains), one PCRE a line; it is kept out
# of the repository, since naming them here would publish them. Each line is wrapped in a group, so
# an inline flag such as (?i) applies to that term alone.
# Prints each distinct hit once as `<kind> <where>: <match>`; exits 1 when there are hits.
# Differs from 65-privacy-sweep.sh by the grouped terms, the path, name and ref checks, and
# deduplicated blob hits.
set -euo pipefail
shopt -s lastpipe

usage='usage: 87-privacy-sweep.sh <repo> <terms-file> [<range>]'
repo=${1:?$usage}
terms=$(sed -e '/^$/d' -e 's/.*/(?:&)/' "${2:?$usage}" | paste -sd'|' -)
range=${3:---all}
cd "$repo"

pattern="$terms"'|/Users/[^/ ]+|/home/[^/ ]+|Dotfiles|\b(?:\d{1,3}\.){3}\d{1,3}\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}|ghp_[A-Za-z0-9]+|gho_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9-]{16,}|AKIA[A-Z0-9]{12,}|xox[abp]-|BEGIN [A-Z ]*PRIVATE KEY|age1[a-z0-9]{20,}|AGE-SECRET|[Pp]assword|[Ss]ecret|[Tt]oken[=:]|Bearer |/nix/store/[a-z0-9]{32}'

hits=0
report() {
  local kind=$1 out
  out=$(rg -o -P "$pattern" | sort -u || true)
  if [[ -n $out ]]; then
    hits=1
    while IFS= read -r m; do printf '%s %s: %s\n' "$kind" "$2" "$m"; done <<<"$out"
  fi
}

declare -A seen
while read -r sha path; do
  [[ -n ${seen[$sha]:-} ]] && continue
  seen[$sha]=1
  [[ $(git cat-file -t "$sha") == blob ]] || continue
  git cat-file -p "$sha" | report blob "$path"
done < <(git rev-list --objects "$range" | awk 'NF >= 2')

git rev-list --objects "$range" | awk 'NF >= 2 { $1 = ""; sub(/^ /, ""); print }' | sort -u | report path '(tree)'

while read -r h; do
  git log -1 --format=%B "$h" | report msg "$h"
  git log -1 --format='%an <%ae>%n%cn <%ce>' "$h" | report ident "$h"
done < <(git rev-list --abbrev-commit "$range")

git for-each-ref --format='%(refname)' | report ref '(refs)'

printf 'identity %s\n' "$(git log --format='%an <%ae> | %cn <%ce>' "$range" | sort | uniq -c | wc -l) distinct pairs" >&2

exit "$hits"
