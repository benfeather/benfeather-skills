import { ToolError } from '@benfeather-skills/engine-runtime'

import { renderValue } from '../core/render.ts'
import { describeStale, importCacheNote, type ImportCacheReport } from '../engine/godot.ts'
import { requireVerdict, verdictData, type Case, type Verdict } from '../verdict/verdict.ts'
import type { ScenarioRun } from './iteration.ts'
import { limitFailure } from './limit-failure.ts'
import type { Played } from './play.ts'
import type { Selected } from './run-selection.ts'
import type { CopyReport } from './verdict.ts'
import type { VideoReport } from './video.ts'

/**
 * What a scenario run that stands returns: its verdict and cases, each run it passed, and for a run
 * by change what it picked and why.
 */
export interface ScenarioResults {
  readonly verdict: Pick<Verdict, 'outcome' | 'line'>
  readonly cases: readonly Case[]
  readonly runs: readonly ScenarioRun[]
  readonly selected?: Selected
  readonly importCache?: ImportCacheReport
}

/** How a run came to play what it played: picked by a change, or a change that picked nothing. */
export type Chosen = Readonly<{ selected?: Selected; nothingToRun?: string }>

/**
 * Why a copy failed: its failures, a timeout, its exit code, or a missing tally.
 * @param copy - The copy.
 * @returns Why a copy failed.
 */
function failureReasons(copy: CopyReport): string[] {
  const timedOut = copy.timedOut === true
  return [
    (copy.failures ?? 0) === 0 ? '' : `${copy.failures} failures`,
    timedOut ? 'timed out' : '',
    (copy.exitCode ?? 0) === 0 ? '' : `exit ${copy.exitCode}`,
    copy.checks === null && !timedOut ? 'no tally' : '',
  ].filter(Boolean)
}

function copySummary(copy: CopyReport): string {
  const stopped = copy.stopped ?? ''
  if (stopped !== '') return `${copy.role} ${stopped}`
  const checks = `${copy.role} ${copy.checks ?? '?'} checks`
  if (copy.ok) return checks
  const why = failureReasons(copy)
  return `${checks}${why.length > 0 ? ` (${why.join(', ')})` : ''}`
}

/**
 * A run's name, its repeat, and in brackets how it drew and its seed: two runs drawn differently
 * aren't like for like, so the label says so.
 * @param run - The run.
 * @returns A run's name, its repeat, and in brackets how it drew and its seed.
 */
function runLabel(run: ScenarioRun): string {
  const notes = [run.render, run.seed === undefined ? undefined : `seed ${run.seed}`].filter(
    (note) => note !== undefined,
  )
  return `${run.name}${run.iteration > 1 ? ` #${run.iteration}` : ''}${notes.length === 0 ? '' : ` (${notes.join(', ')})`}`
}

/**
 * `host N checks, client M checks`, or why each copy failed or stopped.
 * @param run - The run.
 * @returns The text.
 */
function runCopies(run: ScenarioRun): string {
  return (run.copies ?? []).map((copy) => copySummary(copy)).join(', ')
}

/**
 * A video's line: its file with its length and size, or why it has none, and its sheets.
 * @param video - The video.
 * @returns A video's line.
 */
function videoLine(video: VideoReport): string {
  const sheets = video.sheets ?? []
  const facts = [
    video.path,
    video.duration === undefined ? undefined : `${video.duration} s`,
    video.size === undefined ? undefined : `${(video.size / 1_000_000).toFixed(1)} MB`,
  ].filter((fact) => fact !== undefined)
  const shown = [facts.join(', '), video.error ?? '']
  if (sheets.length > 0) shown.push(`sheet${sheets.length === 1 ? '' : 's'}: ${sheets.join(', ')}`)
  return `  video (${video.copy}): ${shown.filter(Boolean).join('; ')}`
}

/**
 * A recorded run's lines: its video's line, its marks, and any note.
 * @param scenarioRun - The scenario run.
 * @param scenarioRun.video - The video.
 * @returns A recorded run's lines.
 */
function videoLines({ video }: ScenarioRun): string[] {
  if (video === undefined) return []
  const marks = video.marks.map((mark) => `${mark.at.toFixed(2)} s ${mark.label}`)
  return [
    videoLine(video),
    ...(marks.length === 0 ? [] : [`  marks: ${marks.join(', ')}`]),
    ...(video.note === undefined ? [] : [`  ${video.note}`]),
  ]
}

function shotLines(run: ScenarioRun): string[] {
  return [
    ...(run.shots === undefined ? [] : [`  shots: ${run.shots}`]),
    ...(run.warning === undefined ? [] : [`  warning: ${run.warning}`]),
  ]
}

/**
 * A failing copy's lines below its run: its FAIL lines, first errors and log.
 * @param copy - The copy.
 * @returns A failing copy's lines below its run.
 */
function copyFailure(copy: CopyReport): string[] {
  const error = copy.error ?? ''
  const log = copy.log ?? ''
  const errors = copy.errors ?? []
  const fails = errors.filter((line) => line.includes('FAIL'))
  const rest = errors.filter((line) => !line.includes('FAIL')).slice(0, 4)
  return [
    `${copy.role}:${error === '' ? '' : ` ${error}`}`,
    ...[...fails, ...rest].map((line) => `  ${line.trim()}`),
    ...(log === '' ? [] : [`  log: ${log}`]),
  ]
}

/**
 * What a failed run adds below its line: each failing copy's lines, its error and its replay.
 * @param run - The run.
 * @returns What a failed run adds below its line.
 */
function runFailure(run: ScenarioRun): string {
  const failing = (run.copies ?? []).filter((copy) => !copy.ok && (copy.stopped ?? '') === '')
  const error = run.error ?? ''
  return [
    ...failing.flatMap((copy) => copyFailure(copy)),
    ...(error === '' ? [] : [`run: ${error}`]),
    ...shotLines(run),
    ...videoLines(run).map((line) => line.trim()),
  ].join('\n')
}

/**
 * Why a copy failed, in a few words: no check ran, its first FAIL line, a timeout, its exit, or an
 * error.
 * @param copy - The copy.
 * @returns Why a copy failed, in a few words.
 */
function copyPoint(copy: CopyReport): string {
  const errors = copy.errors ?? []
  const fail = errors.find((line) => line.includes('FAIL'))?.trim()
  const reasons = [
    copy.error?.split('\n')[0],
    copy.checks === 0 ? 'no check ran' : undefined,
    fail ?? ((copy.failures ?? 0) > 0 ? `${copy.failures} failures` : undefined),
    copy.timedOut === true ? 'timed out' : undefined,
    (copy.exitCode ?? 0) === 0 ? undefined : `exit ${copy.exitCode}`,
    copy.checks === null ? 'no tally' : undefined,
    errors[0]?.trim(),
  ]
  return `${copy.role}: ${reasons.find((reason) => reason !== undefined && reason !== '') ?? 'failed'}`
}

/**
 * A failed run's point: its first failing copy's, else the first sentence of the run's error.
 * @param run - The run.
 * @returns A failed run's point.
 */
function runPoint(run: ScenarioRun): string {
  const copy = (run.copies ?? []).find((c) => !c.ok && (c.stopped ?? '') === '')
  if (copy !== undefined) return copyPoint(copy)
  return run.error?.split(/(?<=\.) |\n/u)[0] ?? 'failed'
}

/**
 * A scenario run as a case of its run's verdict: named by its label, and when it failed, its point
 * (the limit that stopped it measured against its bound, and when), its copies' lines and errors as
 * the failure's text, and the command that replays it, with its seed when its options left that
 * random.
 * @param run - The run.
 * @returns A scenario run as a case of its run's verdict.
 */
function runCase(run: ScenarioRun): Case {
  const seconds = run.seconds === undefined ? {} : { seconds: run.seconds }
  if (run.ok) return { name: runLabel(run), ok: true, ...seconds }
  const { advice = '', ...limit } = limitFailure(run) ?? { point: runPoint(run) }
  const text = [runCopies(run), runFailure(run), advice].filter(Boolean).join('\n')
  return {
    name: runLabel(run),
    ok: false,
    ...seconds,
    failure: { ...limit, ...(text === '' ? {} : { text }) },
    replay: `godot-cli scenario run ${run.name}${run.seed === undefined ? '' : ` --seed ${run.seed}`}`,
  }
}

/**
 * A passed run as a pass returns it: each copy's role, check count and log, without the error lines
 * and exit details a failure needs, so a long batch's result stays small; result.json in each run's
 * folder keeps the rest.
 * @param run - The run.
 * @returns A passed run as a pass returns it.
 */
export function passedRun(run: ScenarioRun): ScenarioRun {
  return {
    name: run.name,
    iteration: run.iteration,
    ...(run.seed === undefined ? {} : { seed: run.seed }),
    ok: run.ok,
    ...(run.seconds === undefined ? {} : { seconds: run.seconds }),
    ...(run.memory === undefined ? {} : { memory: run.memory }),
    ...(run.render === undefined ? {} : { render: run.render }),
    ...(run.note === undefined || run.note === '' ? {} : { note: run.note }),
    ...(run.video === undefined ? {} : { video: run.video }),
    ...(run.shots === undefined ? {} : { shots: run.shots }),
    ...(run.warning === undefined ? {} : { warning: run.warning }),
    copies: (run.copies ?? []).map((copy) => ({
      role: copy.role,
      ok: copy.ok,
      checks: copy.checks ?? null,
      log: copy.log ?? null,
    })),
  }
}

/**
 * A passed run's line: its copies, the earlier pass it returned, and how a change picked it.
 * @param run - The run.
 * @param why - Why.
 * @returns A passed run's line.
 */
function passLine(run: ScenarioRun, why: readonly string[] | undefined): string {
  const reused =
    run.reused === undefined ? '' : `  (job ${run.reused}'s pass on this tree; --fresh plays it)`
  const picked = why === undefined ? '' : `  (picked by ${why.join(', ')})`
  return `PASS  ${runLabel(run)}  ${runCopies(run)}${reused}${picked}`
}

/**
 * What scenario run prints: a plan's recipes, or each passed run with its copies' checks and what
 * it recorded.
 * @param data - The data.
 * @returns What scenario run prints.
 */
export function scenarioText(data: ScenarioResults | unknown[]): string {
  if (Array.isArray(data)) return data.map((plan) => renderValue(plan)).join('\n')
  const { verdict, runs, importCache, selected } = data
  return [
    verdict.line,
    ...(selected === undefined ? [] : [`picked: ${selected.line}`]),
    ...(importCache
      ? [`imported the stale import cache first (${describeStale(importCache)})`]
      : []),
    ...runs.flatMap((r) =>
      [passLine(r, selected?.why[r.name])].concat(shotLines(r), videoLines(r)),
    ),
  ].join('\n')
}

/**
 * `error` with the import the run ran first named after its message, when it ran one.
 * @param error - The error.
 * @param importCache - The import cache.
 * @returns What it gives.
 */
function withImportNote(error: unknown, importCache: ImportCacheReport | null): unknown {
  const note = importCacheNote(importCache)
  if (!(error instanceof ToolError) || note === '') return error
  return new ToolError(error.code, `${error.message}${note}`, error.details, { cause: error })
}

/**
 * What a failure adds of the earlier passes a run returned: a note naming each with its job, as it
 * didn't play them, and `reused` (name to job) in its details.
 * @param reused - The reused.
 * @returns What a failure adds of the earlier passes a run returned.
 */
function reusedRefusal(reused: readonly ScenarioRun[]) {
  if (reused.length === 0) return {}
  const jobs = reused.map(
    (run) => `${run.name}${run.reused === undefined ? '' : ` (job ${run.reused})`}`,
  )
  return {
    note: `Not played, as each passed on this tree before: ${jobs.join(', ')}; --fresh plays them.`,
    details: { reused: Object.fromEntries(reused.map((run) => [run.name, run.reused])) },
  }
}

/**
 * What a scenario run returns of what it played: its verdict over every run, reused ones included
 * (a failure names them and their jobs), with each passed run (passedRun) and, for a run by change,
 * what it picked and why. Nothing played stands only for `chosen.nothingToRun`, the reason a
 * selection by change reached no scenario.
 *
 * @param played - The played.
 * @param chosen - The chosen.
 * @returns What a scenario run returns of what it played.
 * @throws SCENARIOS_FAILED carrying the verdict and what was picked, for a failed run or one that
 *   played nothing it was named
 */
export function judgedPlay(played: Played, chosen: Chosen = {}): ScenarioResults {
  const all = [...played.reused, ...played.runs]
  const cases = all.map((run) => runCase(run))
  const selected = chosen.selected === undefined ? {} : { selected: chosen.selected }
  const { note, details } = reusedRefusal(played.reused)
  try {
    const run = {
      noun: 'scenario run',
      cases,
      ...(chosen.nothingToRun === undefined ? {} : { nothingToRun: chosen.nothingToRun }),
    }
    const verdict = requireVerdict(run, 'SCENARIOS_FAILED', {
      ...(note === undefined ? {} : { note }),
      details: { ...details, ...selected },
    })
    return {
      ...verdictData(verdict, cases),
      runs: [...played.reused, ...played.runs.map((r) => passedRun(r))],
      ...selected,
      ...(played.importCache ? { importCache: played.importCache } : {}),
    }
  } catch (error) {
    throw withImportNote(error, played.importCache ?? null)
  }
}
