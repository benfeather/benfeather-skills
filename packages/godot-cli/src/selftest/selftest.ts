// godot-dev selftest: builds a small Godot project in a temporary folder and runs godot-dev's own
// commands on it against the real Godot on PATH, one Godot at a time, checking each verdict. It
// needs no project of its own, so the command line runs it before looking for one.
import { checkChecks, engineChecks, gutChecks, leftNothing, sceneChecks } from './checks.ts'
import { build, engineVersion } from './fixture.ts'
import { rigChecks } from './rig.ts'
import { fixtureNote, setUp, tearDown } from './setup.ts'
import { Tally } from './tally.ts'

const selftestUsage = `godot-dev selftest [--keep DIR] [--gut DIR]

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
    // oxlint-disable-next-line eslint/no-console -- selftest's usage is its output
    console.log(selftestUsage)
    return 0
  }
  const setup = setUp(args)
  const tally = new Tally(setup.root)
  try {
    build(setup.root, setup.gut)
    engineChecks(tally)
    checkChecks(tally)
    gutChecks(tally, setup.gut !== null)
    sceneChecks(tally)
    rigChecks(tally)
    leftNothing(tally)
  } finally {
    tearDown(setup)
  }
  // oxlint-disable-next-line eslint/no-console -- the verdict is selftest's output
  console.log(json ? tally.json() : tally.text(fixtureNote(setup, engineVersion())))
  return tally.verdict().outcome === 'passed' ? 0 : 1
}
