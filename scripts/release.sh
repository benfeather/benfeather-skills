#!/usr/bin/env bash
# Cuts release v<version>: prepends a CHANGELOG.md section listing the commits since the previous
# v* tag (every commit, for the first release), stamps <version> into every tracked pin (a line
# `version=<semver> # scripts/release.sh stamps ...`, like no-prose's launcher, so the tagged
# skills run the packages published from that tag), commits both, tags it, and pushes the commit
# and tag to origin's default branch in one atomic push. The tag starts
# .github/workflows/release.yml, which publishes every public package at <version>. Run it on an
# up-to-date, clean checkout of the default branch.
#
# Refuses a version that isn't semver, a tag or changelog section that exists already (so a second
# run for one version fails), a version below the latest release, and an empty release. When the
# push fails, the local commit and tag are undone so the run can be retried.
#
#   scripts/release.sh <version>
set -euo pipefail

die() {
  echo "release: $*" >&2
  exit 1
}

(($# == 1)) || {
  echo "usage: release.sh <version>" >&2
  exit 2
}
version=${1#v}
tag=v$version
semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$'
[[ $version =~ $semver ]] || die "'$1' is not a semver version (like 1.2.3 or 1.2.3-rc.1)"
core=("${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}")

cd "$(git rev-parse --show-toplevel)"
[[ -z $(git status --porcelain) ]] || die "the working tree has uncommitted changes"
branch=$(git ls-remote --symref origin HEAD | sed -n 's#^ref: refs/heads/\(.*\)\tHEAD$#\1#p')
[[ -n $branch ]] || die "can't read origin's default branch"
[[ $(git branch --show-current) == "$branch" ]] || die "check out $branch, origin's default branch"
git fetch -q origin "$branch"
[[ $(git rev-parse HEAD) == $(git rev-parse FETCH_HEAD) ]] ||
  die "$branch differs from origin/$branch: pull or push first"

git rev-parse -q --verify "refs/tags/$tag" >/dev/null && die "tag $tag exists already"
[[ -z $(git ls-remote --tags origin "refs/tags/$tag") ]] || die "tag $tag exists on origin already"
[[ -f CHANGELOG.md ]] && grep -q "^## $tag " CHANGELOG.md && die "CHANGELOG.md has $tag already"

range=HEAD
if previous=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null); then
  range=$previous..HEAD
  [[ ${previous#v} =~ $semver ]] || die "the previous tag $previous is not semver"
  for i in 0 1 2; do
    if ((core[i] > BASH_REMATCH[i + 1])); then break; fi
    if ((core[i] < BASH_REMATCH[i + 1])); then die "$tag is below the latest release, $previous"; fi
  done
  if [[ ${core[*]} == "${BASH_REMATCH[*]:1:3}" && -z ${BASH_REMATCH[4]} ]]; then
    die "$previous is released, so $tag must be above it"
  fi
fi
entries=$(git log --no-merges --format='- %s (%h)' "$range")
[[ -n $entries ]] || die "no commits since $previous to release"

{
  echo '# Changelog'
  echo
  echo "## $tag ($(date -u +%Y-%m-%d))"
  echo
  echo "$entries"
  if [[ -f CHANGELOG.md ]]; then
    echo
    sed '1{/^# Changelog$/d;};' CHANGELOG.md | sed '1{/^$/d;}'
  fi
} >CHANGELOG.md.new
mv CHANGELOG.md.new CHANGELOG.md

pin_line='^version=[^ ]* (# scripts/release\.sh stamps)'
while IFS= read -r pin; do
  sed -E "s|$pin_line|version=$version \\1|" "$pin" >"$pin.new"
  cat "$pin.new" >"$pin" # cat, not mv, keeps the pin's mode
  rm "$pin.new"
  git add "$pin"
done < <(git grep -l -E "$pin_line" || true)

start=$(git rev-parse HEAD)
git add CHANGELOG.md
git commit -qm "Release $tag"
git tag -a "$tag" -m "Release $tag"
if ! git push -q --atomic origin "HEAD:refs/heads/$branch" "refs/tags/$tag"; then
  git tag -d "$tag" >/dev/null
  git reset -q --hard "$start"
  die "the push failed; the release commit and tag are undone"
fi
echo "release: pushed $tag; .github/workflows/release.yml publishes it"
