#!/usr/bin/env bash
# Packs every public package (a packages/*/package.json not marked "private") at <version> into
# <outdir>, clearing the tarballs already there, then runs that package's tarball test against the
# tarball it packed, so the tarball tested is the tarball published. Fails when a public package has
# no test:tarball script, or when any tarball test fails. Each package.json is stamped for the pack
# and restored after. The release workflow and the gate's `bun run tarball` both run it.
#
#   scripts/pack-release.sh <version> <outdir>
set -euo pipefail

if (($# != 2)); then
  echo "usage: pack-release.sh <version> <outdir>" >&2
  exit 2
fi
version=$1
semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$'
if [[ ! $version =~ $semver ]]; then
  echo "pack-release: '$version' is not a semver version (like 1.2.3 or 1.2.3-rc.1)" >&2
  exit 2
fi

root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$2"
outdir=$(cd "$2" && pwd)
rm -f "$outdir"/*.tgz
saved=$(mktemp -d)
restore() {
  local manifest
  for manifest in "$saved"/*.json; do
    [[ -e $manifest ]] && cp "$manifest" "$root/packages/$(basename "$manifest" .json)/package.json"
  done
  rm -rf "$saved"
}
trap restore EXIT

packed=0
for manifest in "$root"/packages/*/package.json; do
  [[ $(jq -r '.private // false' "$manifest") == true ]] && continue
  dir=$(dirname "$manifest")
  name=$(jq -r .name "$manifest")
  if [[ $(jq -r '.scripts["test:tarball"] // ""' "$manifest") == "" ]]; then
    echo "pack-release: public package $name has no test:tarball script" >&2
    exit 1
  fi
  cp "$manifest" "$saved/$(basename "$dir").json"
  jq --arg v "$version" '.version = $v' "$saved/$(basename "$dir").json" >"$manifest"
  tarball=$(cd "$dir" && bun pm pack --quiet --destination "$outdir" | tail -n 1)
  echo "pack-release: packed $name@$version as $tarball"
  (cd "$dir" && PACKED_TARBALL=$tarball bun run test:tarball)
  packed=$((packed + 1))
done

if ((packed == 0)); then
  echo "pack-release: no public packages under packages/" >&2
  exit 1
fi
