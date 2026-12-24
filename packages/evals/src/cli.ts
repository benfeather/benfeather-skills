#!/usr/bin/env bun
import { relative } from 'node:path'
import { parseArgs } from 'node:util'

import { BUILT_CONDITIONS, withCondition } from './build-condition.ts'
import { EvalsError } from './evals-error.ts'
import { gradeFixture } from './grade-fixture.ts'
import type { Effort, Harness, Tier } from './harness.ts'
import { GRADER_TIMEOUT_MS, graderFor, HARNESSES, namedGrader } from './harnesses/all.ts'
import { loadFixture } from './load-fixture.ts'
import { machine } from './machine.ts'
import { runFixture, whyUnsealed } from './run-fixture.ts'

const TIERS: readonly Tier[] = ['fast', 'standard', 'deep']

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high']

/** Who grades each harness's runs by default, a line each. */
const GRADER_LINES = [...HARNESSES.keys()]
  .map(
    (name) =>
      `${name} runs are graded by ${graderFor(name).name} on ${graderFor(name).models.standard}`,
  )
  .join(',\n')

const USAGE = `Usage: skill-evals run --fixture <dir> --condition <${BUILT_CONDITIONS.join('|')}|dir>
                       --harness <${[...HARNESSES.keys()].join('|')}> --runs <dir>
                       [--skills <dir>] [--commit <rev>] [--as <name>] [--plant <skill-dir>]...
                       [--instruct <line>] [--tier <${TIERS.join('|')}>] [--effort <${EFFORTS.join('|')}>]
                       [--trigger <turns>]

Runs the fixture's prompt once, headlessly, in a clone of its repo at the pinned
commit, with a HOME holding only the condition's skills and instructions. Writes
a run folder under <runs>/<fixture>/ and prints its path. Tier defaults to
standard, effort to medium. none and upstream are built from the pinned sources
this package ships in conditions/; ours from --skills, a committed skills folder
at its repo's HEAD (default: skills/ at the root of the current repo), or at
--commit. --as names that build, so one cohort can hold two: --as current
--commit <rev>, and --as rewritten. --plant adds a skill folder to a built
condition, and --instruct a line to its user-level instructions; any other
--condition is a condition folder. The harness's
credential comes from the environment: CLAUDE_CODE_OAUTH_TOKEN (claude
setup-token) or ANTHROPIC_API_KEY for claude, CODEX_API_KEY or
CODEX_ACCESS_TOKEN for codex. On Linux the agent is sealed: it sees its clone, its
HOME and its programs, and nothing else of the machine. Elsewhere, or without
bwrap, the run is made unsealed, and says so on stderr and in run.json.
--trigger makes a trigger run, for claude alone: the agent is stopped after that
many turns, and activation.json says which skills it had opened. run.json marks it,
and scorecard leaves it out.

       skill-evals seal --harness <harness>

Exits 0 when this machine can seal the harness's agents, and 1, saying why, when
it can't.

       skill-evals scorecard --fixture <dir> --runs <dir> [--grader <harness>:<model>]
                             [--pair <condition>,<condition>]

Grades every run of the fixture under <runs>/<fixture>/: replays the fixture's
checks on each run that has no recorded results, has a grader judge each cross-condition pair of runs
blind, at medium effort, in both orders, and writes scorecard.json and
scorecard.md there. Prints the scorecard. Refuses runs made under another
rubric, keep rule, checks or check scripts. Needs the grader's credential.
A fixture with "graderSeesRun": true also shows the grader each run's final
reply and the commands it ran. Each settled pair gets a Why section: what the
preferred side did that the other did not, from one more grader call.
${GRADER_LINES},
unless --grader names one for every run, such as codex:gpt-6.3-astra. Verdicts
are kept per grader, so changing it asks for them all again.
--pair grades the runs of two conditions alone, into scorecard-<one>-vs-<other>
files of their own: by the keep rule when one is its baseline, else as its tie
pair, leaving the fixture's registration as it is.
A grader that fails 3 judgements in a row, as on a usage limit, is stopped and its
remaining judgements skipped; the other grader's cohorts are still graded, and the
command exits 1. Rerun it later to ask only for the skipped and failed judgements.

       skill-evals recheck --fixture <dir> --runs <dir>

Replays the fixture's checks on its recorded runs, for a check that misread the
outcome or gave way on a busy machine, and records what they find beside what they
found before. Runs made before the checks changed are amended to them, and
scorecard then grades them, naming the amendment, on the judgements they have.
Refuses, changing nothing, when the rubric, keep rule or graderSeesRun changed
too, or when no commit of the fixture's repo holds the version a run was made
under. When no run needs amending, replays every run's checks. Existing scorecards
are renamed superseded-<time>-…; make them again with scorecard. Needs no credential.`

/**
 * Checks a flag's value against its allowed values.
 *
 * @param name - The flag.
 * @param value - Its value.
 * @param allowed - The values it may take.
 * @returns The value, narrowed.
 */
function oneOf<T extends string>(
  name: string,
  value: string | undefined,
  allowed: readonly T[],
): T {
  const match = allowed.find((option) => option === value)
  if (match === undefined) throw new UsageError(`--${name} must be one of ${allowed.join(', ')}`)
  return match
}

/**
 * Finds the harness `--harness` names.
 *
 * @param name - The flag's value.
 * @returns The harness.
 */
function chosenHarness(name: string | undefined): Harness {
  const harness = HARNESSES.get(name ?? '')
  if (harness === undefined)
    throw new UsageError(`--harness must be one of ${[...HARNESSES.keys()].join(', ')}`)
  return harness
}

/**
 * Reads the turn limit `--trigger` sets.
 *
 * @param text - The flag's value.
 * @returns The limit, or undefined for a full run.
 */
function chosenTurns(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  if (!/^[1-9]\d*$/u.test(text)) throw new UsageError('--trigger must be a whole number of turns')
  return Number(text)
}

/** The command line is wrong. */
class UsageError extends Error {}

/**
 * Chooses who grades: the grader `--grader` names, for every run, else each harness's default.
 *
 * @param name - The flag's value.
 * @returns Picks a harness's grader.
 */
function chosenGrader(name: string | undefined): (harness: string) => Harness {
  if (name === undefined) return graderFor
  const grader = namedGrader(name)
  if (grader === undefined) {
    const harnesses = [...HARNESSES.keys()].join('|')
    throw new UsageError(`--grader must be <${harnesses}>:<model>`)
  }
  return () => grader
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    fixture: { type: 'string' },
    condition: { type: 'string' },
    harness: { type: 'string' },
    runs: { type: 'string' },
    plant: { type: 'string', multiple: true, default: [] },
    skills: { type: 'string' },
    commit: { type: 'string' },
    as: { type: 'string' },
    grader: { type: 'string' },
    pair: { type: 'string' },
    instruct: { type: 'string' },
    trigger: { type: 'string' },
    tier: { type: 'string', default: 'standard' },
    effort: { type: 'string', default: 'medium' },
    help: { type: 'boolean', default: false },
  },
})

try {
  if (values.help) {
    console.log(USAGE)
  } else if (positionals[0] === 'scorecard') {
    if (values.fixture === undefined || values.runs === undefined) {
      throw new UsageError('--fixture and --runs are required')
    }
    const { scorecard, report } = await gradeFixture(
      await loadFixture(values.fixture, machine.exec),
      values.runs,
      {
        ...machine,
        graderFor: chosenGrader(values.grader),
        graderTimeoutMs: GRADER_TIMEOUT_MS,
      },
      values.pair?.split(','),
    )
    console.log(report)
    process.exitCode = scorecard.cohorts.some(({ stopped }) => stopped !== null) ? 1 : 0
  } else if (positionals[0] === 'recheck') {
    if (values.fixture === undefined || values.runs === undefined) {
      throw new UsageError('--fixture and --runs are required')
    }
    const { recheckCommand } = await import('./recheck-command.ts')
    console.log(await recheckCommand(values.fixture, values.runs, machine))
  } else if (positionals[0] === 'seal') {
    const refusal = await whyUnsealed(chosenHarness(values.harness), machine)
    console.log(refusal ?? 'agents run sealed here')
    process.exitCode = refusal === null ? 0 : 1
  } else {
    if (positionals[0] !== 'run')
      throw new UsageError('the commands are run, seal, scorecard and recheck')
    if (
      values.fixture === undefined ||
      values.condition === undefined ||
      values.runs === undefined
    ) {
      throw new UsageError('--fixture, --condition and --runs are required')
    }
    const harness = chosenHarness(values.harness)
    const fixture = await loadFixture(values.fixture, machine.exec)
    const tier = oneOf<Tier>('tier', values.tier, TIERS)
    const effort = oneOf<Effort>('effort', values.effort, EFFORTS)
    const maxTurns = chosenTurns(values.trigger)
    const { condition: chosen, plant, runs, skills, commit, as, instruct } = values
    const { dir, run, ending } = await withCondition(
      { condition: chosen, plant, skills, commit, as, instruct },
      (condition) =>
        runFixture(
          {
            fixture,
            condition,
            harness,
            tier,
            effort,
            runsDir: runs,
            maxTurns,
          },
          machine,
        ),
    )
    const { record, activation } = run
    console.log(relative(process.cwd(), dir))
    console.log(
      `exit ${record.exitCode}, ${ending.text}, ${record.turns} turns, ` +
        `${record.tokens.output} output tokens, cost ${record.costUsd ?? 'n/a'}, ${activation.length} skill files opened`,
    )
    if (record.sealRefusal !== null) console.error(`not sealed: ${record.sealRefusal}`)
    process.exitCode = ending.ok ? 0 : 1
  }
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${USAGE}`)
    process.exitCode = 2
  } else if (error instanceof EvalsError) {
    console.error(
      `skill-evals could not run (${error.reason}): ${error.message}`,
      error.cause ?? '',
    )
    process.exitCode = 2
  } else {
    throw error
  }
}
