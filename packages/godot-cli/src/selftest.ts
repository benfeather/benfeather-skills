// godot-dev selftest: builds a small Godot project in a temporary folder and runs godot-dev's own
// commands on it against the real Godot on PATH, one Godot at a time, checking each verdict. It
// needs no project of its own, so the command line runs it before looking for one.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  checkChecks,
  engineChecks,
  gutChecks,
  leftNothing,
  sceneChecks,
} from './selftest-checks.ts'
import { build, engineVersion } from './selftest-fixture.ts'
import { rigChecks } from './selftest-rig.ts'
import { Tally } from './selftest-tally.ts'

function gutSource(given: string | undefined): string | null {
  const source = given ?? process.env['GODOT_DEV_GUT']
  if (source === undefined || source === '') return null
  const path = resolve(source)
  if (!existsSync(join(path, 'gut_cmdln.gd')))
    throw new Error(`${path} has no gut_cmdln.gd: pass an addons/gut folder`)
  return path
}

export const selftestUsage = `godot-dev selftest [--keep DIR] [--gut DIR]

Builds a small Godot project in a temporary folder and runs godot-dev's own commands on it against
the Godot on PATH (or $GODOT), one Godot at a time: import and doctor run; engine run fails a script
error despite exit 0, a nonzero exit and a hung run, and loads a -s script after the autoloads;
check types fails a broken and a warning-only script and passes clean ones; scene inspect reads the
tree; scene shot draws non-blank PNGs (software, 2D, a setup script, the GPU when there is one);
scene movie writes an mp4 and a strip; scene trace catches the fixture's one-frame jump; scene rig reads a two-bone rig and scene clips
its walk's root travel and its difference from another library; and no
command leaves files outside .godot/ and .tmp/. The test checks need GUT, copied from --gut or
$GODOT_DEV_GUT (an addons/gut folder); without it they SKIP. Prints the verdict first, then each
check; exits 1 on any FAIL. --keep builds the fixture in DIR (new or empty) and keeps it.`

/** Runs every check and prints the verdict, then each check; returns the exit status. */
export function selftest(args: readonly string[], json: boolean): number {
  if (args.includes('--help')) {
    console.log(selftestUsage)
    return 0
  }
  const option = (name: string) => {
    const index = args.indexOf(name)
    return index < 0 ? undefined : args[index + 1]
  }
  const keep = option('--keep')
  const gut = gutSource(option('--gut'))
  const root =
    keep === undefined ? mkdtempSync(join(tmpdir(), 'godot-dev-selftest-')) : resolve(keep)
  if (keep !== undefined) {
    if (existsSync(root) && readdirSync(root).length > 0)
      throw new Error(`--keep ${root} is not empty`)
    mkdirSync(root, { recursive: true })
  }
  const tally = new Tally(root)
  try {
    build(root, gut)
    engineChecks(tally)
    checkChecks(tally)
    gutChecks(tally, gut !== null)
    sceneChecks(tally)
    rigChecks(tally)
    leftNothing(tally)
  } finally {
    if (keep === undefined) rmSync(root, { recursive: true, force: true })
  }
  const { PASS: passed, FAIL: failed, SKIP: skipped } = tally.counts
  if (json)
    console.log(
      JSON.stringify({
        version: 1,
        ok: failed === 0,
        passed,
        failed,
        skipped,
        checks: tally.lines,
      }),
    )
  else {
    console.log(
      `${failed > 0 ? 'FAIL' : 'PASS'} selftest: ${passed} passed, ${failed} failed, ${skipped} skipped`,
    )
    console.log(
      `fixture: ${root}${keep === undefined ? ' (removed)' : ''} (Godot ${engineVersion()}${gut === null ? '' : ', GUT'})`,
    )
    console.log(tally.lines.join('\n'))
  }
  return failed > 0 ? 1 : 0
}
