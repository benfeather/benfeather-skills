#!/usr/bin/env bash
# scratch_repo_test.sh: proves the TypeScript assets make a working repo. It builds a scratch Bun
# workspace from assets/ts (root/ at its root, package/ as packages/sample), adds one module with a
# test, and runs the repo's gate: green as built, then red on one planted fault per check, each
# naming the check that caught it, so a check that stopped looking at the code fails here too.
#
# The install is frozen to scratch-repo.lock, so a tool's new release cannot turn this repo's gate
# red, and the verdict follows from the assets and this folder alone. So --if-changed, which the
# root `ts-assets` script passes, skips the run on a branch that changes neither since it left
# origin/master. After changing a dependency in the assets, rerun with --relock and commit the lock.
# Bun fetches what its cache lacks, so the first run on a machine needs the network.
#
#   bash scratch_repo_test.sh [--if-changed | --relock]
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd -P)
assets=$(cd "$here/../assets/ts" && pwd -P)
lock=$here/scratch-repo.lock
if [[ ${1:-} == --if-changed ]] && base=$(git -C "$here" merge-base HEAD origin/master) &&
  git -C "$here" diff --quiet "$base" -- "$assets" "$here" &&
  [[ -z $(git -C "$here" status --porcelain -- "$assets" "$here") ]]; then
  echo 'scratch-repo: skipped, the assets are as origin/master has them'
  exit 0
fi
# By its real path: macOS's /var/folders is a link, which turbo and git resolve
scratch=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$scratch"' EXIT
export TURBO_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1

cp -R "$assets/root/." "$scratch"
mkdir -p "$scratch/packages/sample/src" "$scratch/packages/sample/tests"
cp -R "$assets/package/." "$scratch/packages/sample"
cd "$scratch"

cat >packages/sample/src/index.ts <<'TS'
/**
 * Clamps a value to a range.
 * @param value - The value to clamp.
 * @param low - The least the result may be.
 * @param high - The most the result may be.
 * @returns The value, or the bound it passed.
 */
export function clamp(value: number, low: number, high: number): number {
  if (value < low) return low
  return Math.min(value, high)
}
TS
cat >packages/sample/tests/index.test.ts <<'TS'
import { expect, it } from 'vitest'

import { clamp } from '../src/index.ts'

it('holds a value inside its range and stops one outside at the bound', () => {
  expect(clamp(5, 0, 10)).toBe(5)
  expect(clamp(-1, 0, 10)).toBe(0)
  expect(clamp(11, 0, 10)).toBe(10)
})
TS

if [[ ${1:-} == --relock ]]; then
  bun install --ignore-scripts >/dev/null
  cp bun.lock "$lock"
  echo "scratch-repo: wrote $lock"
else
  cp "$lock" bun.lock
  if ! bun install --frozen-lockfile --ignore-scripts >install.log 2>&1; then
    cat install.log >&2
    echo "scratch-repo: the assets' dependencies differ from scratch-repo.lock: rerun with --relock and commit it" >&2
    exit 1
  fi
  rm install.log
fi

# The index is what turbo hashes and what each fault is undone from
git init -q
git add -A

if ! bun run check >gate.log 2>&1; then
  cat gate.log >&2
  echo "scratch-repo: the gate is red on the assets as shipped" >&2
  exit 1
fi

# The gate must go red on a fault, with output naming the check that caught it.
#   red <what is planted> <pattern the gate's output must hold> <file> <sed script planting it>
failed=0
red() {
  local fault=$1 names=$2 file=$3 plant=$4
  sed -i.bak "$plant" "$file" && rm "$file.bak"
  if bun run check >gate.log 2>&1; then
    echo "scratch-repo: the gate stayed green with $fault" >&2
    failed=1
  elif ! grep -Eq "$names" gate.log; then
    cat gate.log >&2
    echo "scratch-repo: the gate went red with $fault, but not on /$names/" >&2
    failed=1
  fi
  git checkout -q -- .
}

source=packages/sample/src/index.ts
test=packages/sample/tests/index.test.ts
red 'an unformatted line' 'Failed: +//#fmt' "$test" \
  's/^  expect(clamp(5/  expect( clamp(5/'
red 'a lint suppression with no reason' 'eslint-comments\(require-description\)' "$source" \
  's|^  return Math|  // oxlint-disable-next-line eslint/no-console\n  return Math|'
red 'a function past the parameter cap' 'eslint\(max-params\)' "$test" \
  's/^it(/const sum = (a: number, b: number, c: number, d: number, e: number): number => a + b + c + d + e\n\nit(/;s/^})$/  expect(sum(1, 1, 1, 1, 1)).toBe(5)\n})/'
red 'a coverage-ignore comment' 'eslint\(no-warning-comments\)' "$source" \
  's|^  return Math|  /* v8 ignore next */\n  return Math|'
red 'a type error' 'TS2322' "$source" \
  's/^  return Math.*/  const high2: number = String(high)\n  return Math.min(value, high2)/'
red 'a branch no test reaches' 'does not meet global threshold' "$source" \
  's/^  return Math/  if (Number.isNaN(value)) return high\n  return Math/'
red 'a test over the time budget' 'Test timed out' "$test" \
  "s/^it(.*/it('waits', async () => {\n  await Bun.sleep(5000)/"
red 'a fallow suppression with no reason' '^stale-suppression:.*missing a reason' "$source" \
  's|^export function|// fallow-ignore-next-line unused-export\nexport function|'

((failed == 0)) || exit 1
echo 'scratch-repo: green as shipped, red on each of 8 planted faults'
