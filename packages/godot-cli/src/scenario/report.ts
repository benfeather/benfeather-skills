import { renderValue, tallyLine } from '../core/render.ts'
import { describeStale, type ImportCacheReport } from '../engine/godot.ts'
import type { ResultView } from '../verify/steps.ts'
import type { ScenarioRun } from './iteration.ts'
import type { CopyReport } from './verdict.ts'
import type { VideoReport } from './video.ts'

export interface ScenarioResults {
  readonly runs: readonly ScenarioRun[]
  readonly importCache?: ImportCacheReport
  /** Why nothing played: --since named no scenario. */
  readonly result?: string
}

/** Why a copy failed: its failures, a timeout, its exit code, or a missing tally. */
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

const seedNote = (run: { readonly seed?: number | undefined }) =>
  run.seed === undefined ? '' : ` (seed ${run.seed})`

/**
 * A run's name, its repeat, and in brackets how it drew and its seed: two runs drawn differently
 * aren't like for like, so the label says so.
 */
export function runLabel(run: ScenarioRun): string {
  const notes = [run.render, run.seed === undefined ? undefined : `seed ${run.seed}`].filter(
    (note) => note !== undefined,
  )
  return `${run.name}${run.iteration > 1 ? ` #${run.iteration}` : ''}${notes.length === 0 ? '' : ` (${notes.join(', ')})`}`
}

/** `host N checks, client M checks`, or why each copy failed or stopped. */
function runCopies(run: ScenarioRun): string {
  return (run.copies ?? []).map((copy) => copySummary(copy)).join(', ')
}

/** A video's line: its file with its length and size, or why it has none, and its sheets. */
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

/** A recorded run's lines: its video's line, its marks, and any note. */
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

/** A failing copy's lines below its run: its FAIL lines, first errors and log. */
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

/** What a failed run adds below its line: each failing copy's lines, its error and its replay. */
function runFailure(run: ScenarioRun): string {
  const failing = (run.copies ?? []).filter((copy) => !copy.ok && (copy.stopped ?? '') === '')
  const error = run.error ?? ''
  return [
    ...failing.flatMap((copy) => copyFailure(copy)),
    ...(error === '' ? [] : [`run: ${error}`]),
    ...shotLines(run),
    ...videoLines(run).map((line) => line.trim()),
    ...(run.seed === undefined
      ? []
      : [`replay: godot-dev scenario run ${run.name} -- --seed ${run.seed}`]),
  ].join('\n')
}

/**
 * A failed batch's details, step-shaped so they render one line a run: each failed run in full, its
 * copies' essentials below it, and each passed run as its name, check counts and shot folder, since
 * a long batch's passes, each copy's log path included, would bury the failures.
 */
export function failureSteps(runs: readonly ScenarioRun[]): unknown[] {
  return runs.map((r) =>
    r.ok
      ? {
          step: [`${runLabel(r)}  ${runCopies(r)}`, ...shotLines(r)].join('\n'),
          ok: true,
          name: r.name,
          iteration: r.iteration,
          ...(r.seed === undefined ? {} : { seed: r.seed }),
          ...(r.render === undefined ? {} : { render: r.render }),
          ...(r.shots === undefined ? {} : { shots: r.shots }),
        }
      : {
          step: runLabel(r),
          ok: false,
          data: r,
          error: [runCopies(r), runFailure(r)].filter(Boolean).join('\n'),
        },
  )
}

/**
 * A passed run as a pass returns it: each copy's role, check count and log, without the error lines
 * and exit details a failure needs, so a long batch's result stays small; result.json in each run's
 * folder keeps the rest.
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
 * What scenario run prints: a plan's recipes, or each passed run with its copies' checks and what
 * it recorded.
 */
export function scenarioText(data: unknown): string {
  if (Array.isArray(data)) return data.map((plan) => renderValue(plan)).join('\n')
  const { runs, importCache, result } = data as ScenarioResults
  return [
    ...(result === undefined ? [] : [result]),
    ...(importCache
      ? [`imported the stale import cache first (${describeStale(importCache)})`]
      : []),
    ...runs.flatMap((r) => [
      `PASS  ${runLabel(r)}  ${runCopies(r)}${r.reused === undefined ? '' : `  (job ${r.reused}'s pass on this tree; --fresh plays it)`}`,
      ...shotLines(r),
      ...videoLines(r),
    ]),
  ].join('\n')
}

interface RunVerdict {
  readonly name?: string
  readonly iteration?: number
  readonly seed?: number
  readonly render?: string
  readonly ok: boolean
  readonly step?: string
  readonly data?: {
    readonly name?: string
    readonly iteration?: number
    readonly seed?: number
    readonly render?: string
  }
}

/** A run's tally label; a failure step of an older record has its name only in its step line. */
function verdictLabel(run: RunVerdict): string {
  const name = run.name ?? run.data?.name ?? run.step?.split('  ')[0]?.replace(/ #\d+$/u, '')
  const render = run.render ?? run.data?.render
  return `${name} #${run.iteration ?? run.data?.iteration ?? 1}${seedNote({ seed: run.seed ?? run.data?.seed })}${render === undefined ? '' : ` (${render})`}`
}

/**
 * Each scenario run with its verdict and iteration, failures first, and how many passed: from a
 * pass's runs, or a SCENARIOS_FAILED failure's steps.
 */
export function scenarioTally(result: ResultView): string | null {
  const runs = result.ok
    ? (result.data as Partial<ScenarioResults> | null)?.runs
    : result.error?.code === 'SCENARIOS_FAILED'
      ? (result.error.details as RunVerdict[])
      : undefined
  if (!Array.isArray(runs) || runs.length === 0) return null
  return tallyLine(
    'scenario runs',
    runs.map((run) => ({ label: verdictLabel(run), ok: run.ok })),
  )
}
