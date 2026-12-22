// godot-cli selftest: builds a small Godot project in a temporary folder and runs godot-cli's own
// commands on it against the real Godot on PATH, checking each verdict: the import first, then each
// group of checks in a worktree of its own, side by side. It needs no project of its own, so the
// command line runs it before looking for one.
import { ownEnv } from '@benfeather-skills/engine-runtime'

import {
  checkChecks,
  drawnChecks,
  engineChecks,
  gutChecks,
  hasGpu,
  importCheck,
  leftNothing,
  readChecks,
  type Draws,
} from './checks.ts'
import { build, engineVersion, worktree } from './fixture.ts'
import { fixtureNote, setUp, tearDown } from './setup.ts'
import { cliRunner, Tally, type Checker, type Run } from './tally.ts'

/** What the selftest runs on: the environment, how it runs godot-cli, and what it draws with. */
export interface SelftestMachine extends Draws {
  readonly env: Readonly<NodeJS.ProcessEnv>
  readonly run: Run
}

/**
 * This machine, as the command line's selftest runs on it.
 *
 * @returns This process's environment, this godot-cli, and what this OS and its drivers draw
 *   with.
 */
export function ownMachine(): SelftestMachine {
  const env = ownEnv()
  const software = process.platform !== 'darwin'
  return { env, run: cliRunner(env), software, gpu: hasGpu(env) }
}

const selftestUsage = `godot-cli selftest [--keep DIR] [--gut DIR]

Builds a small Godot project in a temporary folder and runs godot-cli's own commands on it against
the Godot on PATH (or $GODOT), several at once in worktrees of it: import and doctor run; engine run fails a script
error despite exit 0, a nonzero exit and a hung run, and loads a -s script after the autoloads;
check types fails a broken and a warning-only script and passes clean ones; scene inspect reads the
tree; scene shot draws non-blank PNGs (in software, but on a Mac's GPU; 2D; a setup script; the GPU
when there is one);
scene movie writes an mp4 and a strip; scene trace catches the fixture's one-frame jump; scene rig reads a two-bone rig and scene clips
its walk's root travel and its difference from another library; and no
command leaves files outside .godot/ and .tmp/. The test checks need GUT, copied from --gut or
$GODOT_CLI_GUT (an addons/gut folder); without it they SKIP. Prints the verdict first, then each
check; exits 1 on any FAIL. --keep builds the fixture in DIR (new or empty) and keeps it.`

/**
 * Runs each group of checks in a worktree of the fixture, side by side, and adds them to `tally`.
 * @param tally - The fixture's tally, its import done.
 * @param machine - What the checks run on.
 * @param gut - Whether the fixture has GUT.
 */
async function groups(tally: Tally, machine: SelftestMachine, gut: boolean): Promise<void> {
  const checks: Readonly<Record<string, (group: Checker) => Promise<void>>> = {
    engine: engineChecks,
    types: checkChecks,
    gut: (group) => gutChecks(group, gut),
    reads: readChecks,
    drawn: (group) => drawnChecks(group, machine),
  }
  const run = Object.entries(checks).map(async ([name, check]) => {
    const group = new Tally(worktree(tally.root, name), machine.run)
    await check(group)
    return group
  })
  const done = await Promise.all(run)
  for (const group of done) tally.add(group)
  leftNothing(
    tally,
    [tally, ...done].map(({ root }) => root),
  )
}

/**
 * Runs every check and prints the verdict, then each check.
 *
 * @param args - The selftest's arguments.
 * @param json - Whether to print the verdict as one JSON line.
 * @param machine - What the checks run on.
 * @returns The exit status.
 */
export async function selftest(
  args: readonly string[],
  json: boolean,
  machine: SelftestMachine,
): Promise<number> {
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
    await importCheck(tally)
    await groups(tally, machine, setup.gut !== null)
  } finally {
    tearDown(setup)
  }
  // oxlint-disable-next-line eslint/no-console -- the verdict is selftest's output
  console.log(tally.report(json, fixtureNote(setup, version)))
  return tally.status()
}
