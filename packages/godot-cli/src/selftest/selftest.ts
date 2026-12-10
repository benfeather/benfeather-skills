// godot-cli selftest: builds a small Godot project in a temporary folder and runs godot-cli's own
// commands on it against the real Godot on PATH, one Godot at a time, checking each verdict. It
// needs no project of its own, so the command line runs it before looking for one.
import { ownEnv } from '@benfeather-skills/engine-runtime'

import { checkChecks, engineChecks, gutChecks, hasGpu, leftNothing, sceneChecks } from './checks.ts'
import { build, engineVersion } from './fixture.ts'
import { rigChecks } from './rig.ts'
import { fixtureNote, setUp, tearDown } from './setup.ts'
import { cliRunner, Tally, type Run } from './tally.ts'

/** What the selftest runs on: the environment, how it runs godot-cli, and whether there is a GPU. */
export interface SelftestMachine {
  readonly env: Readonly<NodeJS.ProcessEnv>
  readonly run: Run
  readonly gpu: boolean
}

/**
 * This machine, as the command line's selftest runs on it.
 *
 * @returns This process's environment, this godot-cli, and whether a GPU driver is installed.
 */
export function ownMachine(): SelftestMachine {
  const env = ownEnv()
  return { env, run: cliRunner(env), gpu: hasGpu(env) }
}

const selftestUsage = `godot-cli selftest [--keep DIR] [--gut DIR]

Builds a small Godot project in a temporary folder and runs godot-cli's own commands on it against
the Godot on PATH (or $GODOT), one Godot at a time: import and doctor run; engine run fails a script
error despite exit 0, a nonzero exit and a hung run, and loads a -s script after the autoloads;
check types fails a broken and a warning-only script and passes clean ones; scene inspect reads the
tree; scene shot draws non-blank PNGs (software, 2D, a setup script, the GPU when there is one);
scene movie writes an mp4 and a strip; scene trace catches the fixture's one-frame jump; scene rig reads a two-bone rig and scene clips
its walk's root travel and its difference from another library; and no
command leaves files outside .godot/ and .tmp/. The test checks need GUT, copied from --gut or
$GODOT_CLI_GUT (an addons/gut folder); without it they SKIP. Prints the verdict first, then each
check; exits 1 on any FAIL. --keep builds the fixture in DIR (new or empty) and keeps it.`

/**
 * Runs every check and prints the verdict, then each check.
 *
 * @param args - The selftest's arguments.
 * @param json - Whether to print the verdict as one JSON line.
 * @param machine - What the checks run on.
 * @returns The exit status.
 */
export function selftest(args: readonly string[], json: boolean, machine: SelftestMachine): number {
  if (args.includes('--help')) {
    // oxlint-disable-next-line eslint/no-console -- selftest's usage is its output
    console.log(selftestUsage)
    return 0
  }
  const version = engineVersion(machine.env)
  const setup = setUp(args, machine.env)
  const tally = new Tally(setup.root, machine.run)
  try {
    build(setup.root, setup.gut, version)
    engineChecks(tally)
    checkChecks(tally)
    gutChecks(tally, setup.gut !== null)
    sceneChecks(tally, machine.gpu)
    rigChecks(tally)
    leftNothing(tally)
  } finally {
    tearDown(setup)
  }
  // oxlint-disable-next-line eslint/no-console -- the verdict is selftest's output
  console.log(tally.report(json, fixtureNote(setup, version)))
  return tally.status()
}
