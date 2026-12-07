#!/usr/bin/env bash
# release_test.sh: release.sh's changelog, pins, tag and push against a throwaway repository whose
# origin is a local bare repository, each of its refusals (a second run for one version among
# them), and pack-release.sh's choice of packages and its refusals, on a throwaway packages/ tree.
# Then that this repository's pins name its latest release, so a pin can't lag the packages.
# Offline. The gate runs it as `bun run release`.
#
#   bash scripts/release_test.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
failures=0 shown='' out='' case=''

# Reports a failed expectation, with the script's output once per case.
fail() {
  echo "FAIL ($case): $1" >&2
  [[ $shown == "$case" ]] || printf '%s\n' "$out" | sed 's/^/  | /' >&2
  shown=$case failures=$((failures + 1))
}
expect_output() { grep -qF -- "$1" <<<"$out" || fail "the output lacks \"$1\""; }

# A pin release.sh stamps, and a line beside it that it leaves alone.
stamp='# scripts/release.sh stamps each release'"'"'s version here'
pinned() { printf 'version=%s %s\nversion=9.9.9 # not a pin\n' "$1" "$stamp"; }

# A fresh repository in $tmp/$1 ($main), its origin a bare repository ($remote) on master, with
# two pushed commits, the first adding the executable pin skills/s/scripts/run.sh.
setup() {
  local dir=$tmp/$1
  remote=$dir/remote.git main=$dir/main
  git init -q --bare -b master "$remote"
  git init -q -b master "$main"
  git -C "$main" remote add origin "$remote"
  mkdir -p "$main/skills/s/scripts"
  pinned 0.0.0 >"$main/skills/s/scripts/run.sh"
  chmod +x "$main/skills/s/scripts/run.sh"
  git -C "$main" add skills
  commit 'First change'
  commit 'Second change'
  git -C "$main" push -q -u origin master
}
commit() { git -C "$main" commit -q --allow-empty -m "$1"; }
push() { git -C "$main" push -q origin master; }

release() { out=$(cd "$main" && bash "$here/release.sh" "$@" 2>&1); }
releases() { release "$@" || fail "release.sh $* failed"; }
refuses() {
  local before
  before=$(git -C "$main" rev-parse HEAD)
  if release "$1"; then fail "release.sh $1 succeeded"; fi
  expect_output "$2"
  [[ $(git -C "$main" rev-parse HEAD) == "$before" ]] || fail "release.sh $1 moved HEAD"
}
# Fails unless the pin on origin's master stamps version $1 and is still executable.
expect_pin() {
  [[ $(git -C "$remote" show master:skills/s/scripts/run.sh) == "$(pinned "$1")" ]] ||
    fail "the pin isn't stamped $1: $(git -C "$remote" show master:skills/s/scripts/run.sh)"
  [[ $(git -C "$remote" ls-tree master skills/s/scripts/run.sh | cut -d' ' -f1) == 100755 ]] ||
    fail "the pin lost its executable mode"
}
# The section of origin's CHANGELOG.md for tag $1.
section() {
  git -C "$remote" show master:CHANGELOG.md | sed -n "/^## $1 /,/^## /p" | sed '1d;/^## /d'
}

case='first release'
setup first
releases 0.1.0
[[ $(git -C "$remote" rev-parse master) == $(git -C "$main" rev-parse HEAD) ]] ||
  fail "origin's master isn't the release commit"
[[ $(git -C "$remote" rev-parse 'v0.1.0^{commit}') == $(git -C "$main" rev-parse HEAD) ]] ||
  fail "origin's v0.1.0 isn't the release commit"
[[ $(git -C "$remote" log -1 --format=%s master) == 'Release v0.1.0' ]] ||
  fail "the release commit's subject is wrong"
[[ $(git -C "$remote" show master:CHANGELOG.md | head -n 3) == "# Changelog

## v0.1.0 ($(date -u +%Y-%m-%d))" ]] || fail "the changelog doesn't start with v0.1.0's heading"
grep -q '^- First change ([0-9a-f]*)$' <<<"$(section v0.1.0)" || fail "First change isn't listed"
grep -q '^- Second change ([0-9a-f]*)$' <<<"$(section v0.1.0)" || fail "Second change isn't listed"
expect_pin 0.1.0

case='the same version again'
refuses 0.1.0 'tag v0.1.0 exists already'
refuses v0.1.0 'tag v0.1.0 exists already'

case='the same version from a clone without the tag'
git -C "$main" tag -d v0.1.0 >/dev/null
refuses 0.1.0 'tag v0.1.0 exists on origin already'
git -C "$main" fetch -q origin tag v0.1.0

case='nothing new'
refuses 0.2.0 'no commits since v0.1.0 to release'

case='next release'
commit 'Third change'
push
releases v0.2.0
[[ $(section v0.2.0 | grep '^- ' | cut -d' ' -f2-3) == 'Third change' ]] ||
  fail "v0.2.0 should list only Third change"
grep -q '^- First change' <<<"$(section v0.1.0)" || fail "v0.1.0's section is lost"
expect_pin 0.2.0
[[ $(git -C "$remote" show master:CHANGELOG.md | grep -c '^# Changelog$') == 1 ]] ||
  fail "the title repeats"

case='versions not above the latest'
commit 'Fourth change'
push
refuses 0.1.9 'v0.1.9 is below the latest release, v0.2.0'
refuses 0.2.0-rc.1 'v0.2.0 is released, so v0.2.0-rc.1 must be above it'
refuses 1.2 "'1.2' is not a semver version"

case='a changelog section without its tag'
printf '# Changelog\n\n## v0.3.0 (2000-01-01)\n\n- Hand-written\n' >"$main/CHANGELOG.md"
git -C "$main" commit -qam 'Write v0.3.0 by hand'
push
refuses 0.3.0 'CHANGELOG.md has v0.3.0 already'

case='a checkout not ready to release'
echo dirty >"$main/dirty"
refuses 0.4.0 'the working tree has uncommitted changes'
rm "$main/dirty"
commit 'Unpushed change'
refuses 0.4.0 'master differs from origin/master'
git -C "$main" switch -q -c topic
refuses 0.4.0 "check out master, origin's default branch"
git -C "$main" switch -q master

case='a refused push'
push
printf '#!/bin/sh\necho "push refused"\nexit 1\n' >"$remote/hooks/pre-receive"
chmod +x "$remote/hooks/pre-receive"
refuses 0.4.0 'the push failed; the release commit and tag are undone'
git -C "$main" rev-parse -q --verify refs/tags/v0.4.0 >/dev/null && fail "the local tag is left"
[[ -z $(git -C "$main" status --porcelain) ]] || fail "the checkout is dirty"
rm "$remote/hooks/pre-receive"
releases 0.4.0
expect_pin 0.4.0

# A throwaway repository root ($root) with pack-release.sh and the packages $@, each one
# name:private:test, where test is the package's test:tarball script or empty for none.
packages() {
  root=$tmp/pack-$1
  shift
  mkdir -p "$root/scripts"
  cp "$here/pack-release.sh" "$root/scripts/"
  local spec name private test
  for spec in "$@"; do
    IFS=: read -r name private test <<<"$spec"
    mkdir -p "$root/packages/$name"
    echo "$name" >"$root/packages/$name/index.js"
    jq -n --arg name "$name" --argjson private "$private" --arg test "$test" \
      '{name: $name, version: "0.0.0", private: $private, files: ["index.js"]}
       + if $test == "" then {} else {scripts: {"test:tarball": $test}} end' \
      >"$root/packages/$name/package.json"
  done
}
pack() { out=$(bash "$root/scripts/pack-release.sh" "$@" 2>&1); }
packs() { pack "$@" || fail "pack-release.sh $* failed"; }
pack_refuses() {
  if pack "$@"; then fail "pack-release.sh $* succeeded"; fi
}

case='packing the public packages'
# shellcheck disable=SC2016 # the package's test:tarball expands it, not this script
packages public 'pub:false:tar xzOf "$PACKED_TARBALL" package/package.json | grep -q 1.2.3' \
  'priv:true:'
packs 1.2.3 "$tmp/out"
[[ $(cd "$tmp/out" && echo *.tgz) == 'pub-1.2.3.tgz' ]] || fail "packed $(ls "$tmp/out")"
[[ $(jq -r .version "$root/packages/pub/package.json") == 0.0.0 ]] ||
  fail "pub's package.json isn't restored"

case='a failing tarball test'
packages failing 'pub:false:exit 1'
pack_refuses 1.2.3 "$tmp/out"

case='a public package without a tarball test'
packages untested 'pub:false:'
pack_refuses 1.2.3 "$tmp/out"
expect_output 'public package pub has no test:tarball script'

case='no public packages'
packages none 'priv:true:'
pack_refuses 1.2.3 "$tmp/out"
expect_output 'no public packages under packages/'

case='a version that is not semver'
pack_refuses 1.2 "$tmp/out"
expect_output "'1.2' is not a semver version"

case='this repository'"'"'s pins'
repo=$(git -C "$here" rev-parse --show-toplevel)
if latest=$(git -C "$repo" describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null); then
  out=$(git -C "$repo" grep -E "^version=[^ ]* $stamp" || true)
  [[ -n $out ]] || fail "no file holds a pin (version=<semver> $stamp)"
  while IFS= read -r pin; do
    pinned_version=${pin#*:version=}
    pinned_version=${pinned_version%% *}
    [[ -z $pin || $pinned_version == "${latest#v}" ]] ||
      fail "${pin%%:*} pins $pinned_version, not the latest release, ${latest#v}: set it to ${latest#v}"
  done <<<"$out"
else
  fail "no v* tag is reachable from HEAD: fetch the tags (git fetch --tags) and rerun"
fi

if ((failures > 0)); then
  echo "release_test: $failures failed" >&2
  exit 1
fi
echo 'release_test: all passed'
