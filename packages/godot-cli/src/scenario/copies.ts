import { join } from 'node:path'

import { ToolError, run, waitForLog, type ProcessResult } from 'dev-runtime'

import type { ProjectConfig } from '../core/config.ts'
import { compileErrors } from '../engine/godot.ts'
import { withDisplay, type Environment, type Render } from '../engine/visuals.ts'
import { lateJoinerRisk, type RecipeView } from './recipes.ts'
import type { Stall } from './stall.ts'
import { analyzeCopy, outputOf, type ProcessView } from './verdict.ts'
import { copyFrames, type VideoWork } from './video.ts'
import { watchStall } from './watch-stall.ts'

/** The profile's scenario settings, as a run reads them. */
export type NetworkView = Readonly<
  Omit<NonNullable<ProjectConfig['scenarios']>, 'commonArgs' | 'suites' | 'smokeWhen'>
> & {
  readonly commonArgs: readonly string[]
  readonly suites: Readonly<Record<string, readonly string[]>>
}
export interface ScenarioWork {
  readonly godotArgs: readonly string[]
  readonly network: NetworkView
  readonly executable: string
  readonly project: string
  readonly recipe: RecipeView
  /** The game options as given: the recipe's own, then those after scenario run's --. */
  readonly args: readonly string[]
  /** The run's --seed, passed as the profile's seedFlag. */
  readonly seed?: number
  /** The folder the copies shoot into, passed as the profile's outFlag. */
  readonly shots?: string
  readonly directory: string
  readonly port: number
  /**
   * Seconds every copy has: from the host's ready line for a run with peers, so a start the
   * machine's load slows isn't billed to the scenario; from its launch for a run played alone.
   */
  readonly timeout: number
  /** Seconds a host that others join has to log its ready line (hostReadyPattern); 60 by default. */
  readonly startup?: number
  readonly render: Render
  /**
   * An unregistered driver's copies shoot into folders of their own: unlike the registered ones, it
   * may not name its shots by role, and two copies would overwrite each other's.
   */
  readonly ownShots?: true
  /** Only the host draws; every other copy runs headless. */
  readonly headlessClients?: true
  /**
   * The most one copy held over the scenario's recent plays, for each way it drew (play-times.ts):
   * each copy claims its own way's with headroom of the machine's engine memory.
   */
  readonly peaksGB?: Readonly<Partial<Record<Render, number>>>
  /** The --fixed-fps every copy but a recorded one steps at; none for real time. */
  readonly stepFps?: number
  /** The one copy Godot's movie writer records, stepped at the video's fps. */
  readonly video?: VideoWork
}

/** The seconds a host that others join has to log its ready line, unless its work says. */
const startupSeconds = 60

/** The seconds a host that others join has to start: none for a run played alone. */
function startupOf(work: Pick<ScenarioWork, 'recipe' | 'startup'>): number {
  return work.recipe.alone ? 0 : (work.startup ?? startupSeconds)
}

/** The most seconds a run's copies play: the host's startup, then the run's timeout. */
export function copiesSeconds(work: Pick<ScenarioWork, 'recipe' | 'startup' | 'timeout'>): number {
  return startupOf(work) + work.timeout
}

/** The copy that stalled drawing in software, and how (softwareStall). */
export type CopyStall = Stall & Readonly<{ role: string }>

interface Copy {
  readonly role: string
  task: Promise<ProcessResult>
  ended: boolean
  endedAt: number
}

/**
 * The game options one copy gets: the run's as given, then its seed and shot folder under the
 * profile's flags, last so they override the recipe's; with ownShots, a copy but the host shoots
 * into <shots>/<role>.
 */
function copyArgs(work: ScenarioWork, role: string): readonly string[] {
  const { seedFlag, outFlag } = work.network
  const shots =
    work.shots === undefined || work.ownShots !== true || role === 'host'
      ? work.shots
      : join(work.shots, role)
  return [
    ...work.args,
    ...(work.seed === undefined ? [] : [seedFlag, String(work.seed)]),
    ...(shots === undefined ? [] : [outFlag, shots]),
  ]
}

/**
 * How one copy draws: as its run does, but headless for a copy other than the host with
 * headlessClients.
 */
export function copyRender(
  work: Readonly<Pick<ScenarioWork, 'headlessClients' | 'render'>>,
  role: string,
): Render {
  return work.headlessClients === true && role !== 'host' ? 'headless' : work.render
}

/**
 * The command line of one copy of a run, given the engine that plays it; Godot's own log file goes
 * beside the copy's captured output, `<role>.godot.log`, never into the shared user://logs.
 */
export function copyCommand(work: ScenarioWork, executable: string, role = 'host'): string[] {
  const { network, recipe } = work
  const peersFlag = network.peersFlag ?? ''
  return [
    executable,
    '--log-file',
    join(work.directory, `${role}.godot.log`),
    ...work.godotArgs,
    ...copyFrames(work.video, role, work.stepFps),
    ...(copyRender(work, role) === 'headless' ? ['--headless'] : []),
    '--path',
    work.project,
    '-s',
    `res://${network.runner}`,
    '--',
    '--driver',
    `res://${recipe.script}`,
    ...network.commonArgs,
    network.portFlag,
    String(work.port),
    // The host waits for this many peers; an alone run has none to wait for.
    ...(peersFlag !== '' && !recipe.alone ? [peersFlag, '1'] : []),
    ...copyArgs(work, role),
  ]
}

/**
 * How a copy's end stops the others: a copy that fails to load a script at once; any other failure
 * after a grace that lets them print their own tallies and errors. A failed headless client of a
 * drawing host stops none, so the host plays on to its end and keeps its later shots and frames,
 * though the run still fails; a pass stops none.
 */
export function endStops(
  work: Pick<ScenarioWork, 'headlessClients' | 'render'>,
  role: string,
  result: ProcessView,
): 'now' | 'grace' | 'kept' | 'none' {
  if (compileErrors.test(outputOf(result))) return 'now'
  if (result.exitCode === 0 && !result.timedOut) return 'none'
  return role !== 'host' && work.headlessClients === true && work.render !== 'headless'
    ? 'kept'
    : 'grace'
}

/** The copies of one run: each starts on its cue, and the first to fail stops the others. */
class CopyGroup {
  readonly controller = new AbortController()
  private readonly copies: Copy[] = []
  // When every copy is stopped: none until the host is ready, as the timeout counts from then.
  private deadline: number | undefined
  // When every copy is stopped whatever happens: the host's startup and the timeout after it.
  private readonly cap: number
  private grace: ReturnType<typeof setTimeout> | undefined
  // The first copy to fail, and when the others were stopped for it.
  private failed: string | undefined
  private stoppedAt: number | undefined
  // The first copy drawn in software to stall, how, and the watches.
  private stalledWith: CopyStall | undefined
  private readonly unwatch: (() => void)[] = []

  private readonly work: ScenarioWork
  private readonly env: Environment

  constructor(work: ScenarioWork, env: Environment) {
    this.work = work
    this.env = env
    this.cap = Date.now() + copiesSeconds(work) * 1000
    if (work.recipe.alone) this.deadline = this.cap
  }
  /** The first copy drawn in software to stall, and how, if one did. */
  get stalled(): CopyStall | undefined {
    return this.stalledWith
  }

  /** Starts the host, then once it is up its early peers and the client, and waits for them all. */
  async play(): Promise<void> {
    const { work } = this
    const host = this.start('host')
    if (!work.recipe.alone) {
      await this.waitForReady(host)
      this.deadline = Date.now() + work.timeout * 1000
      for (let i = 1; i <= work.recipe.early; i++) this.start(`early${i}`)
      const late = work.recipe.late ?? ''
      if (late !== '') await this.waitForLate(host, late)
      this.start('client')
    }
    await Promise.all(this.copies.map((copy) => copy.task))
  }

  /** Why the run stopped short: a wait cut short because a copy failed says nothing of its own. */
  failure(error: unknown): string {
    const failed = this.failed ?? ''
    return failed !== '' && this.controller.signal.aborted
      ? `stopped after ${failed} failed`
      : String(error)
  }

  /** Stops every copy still running and waits for them all to end. */
  async settle(): Promise<void> {
    if (this.grace) clearTimeout(this.grace)
    for (const stop of this.unwatch) stop()
    this.controller.abort()
    await Promise.allSettled(this.copies.map((copy) => copy.task))
  }

  reports(): Promise<unknown[]> {
    return Promise.all(this.copies.map((copy) => this.report(copy)))
  }

  /**
   * Starts one copy; a drawing copy on a virtual display of its own, since copies presenting
   * through one Xvfb starve each other.
   */
  private start(role: string): Copy {
    const { work } = this
    const copy: Copy = {
      role,
      task: Promise.resolve({} as ProcessResult),
      ended: false,
      endedAt: 0,
    }
    const ended = () => {
      copy.ended = true
      copy.endedAt = Date.now()
    }
    const { signal } = this.controller
    const launch = () =>
      withDisplay(copyRender(work, role), this.env, signal, (displayEnv) =>
        run(copyCommand(work, this.env['GODOT'] ?? work.executable, role), {
          cwd: work.project,
          env: {
            ...displayEnv,
            GODOT_MCP_RUNTIME: '0',
            [work.network.roleEnvironment]: role.startsWith('early') ? 'early' : role,
          },
          signal,
          log: join(work.directory, `${role}.log`),
          // Every copy ends by one deadline, so a late joiner cannot outlive the job's own cap.
          timeoutMs: Math.max(1000, this.cap - Date.now()),
          deadline: () => this.deadline,
          failPattern: compileErrors,
          resultOnAbort: true,
        }),
      )
    copy.task = (async () => {
      let result: ProcessResult
      try {
        result = await launch()
      } catch (error) {
        ended()
        throw error
      }
      ended()
      this.ended(role, result)
      return result
    })()
    if (copyRender(work, role) === 'software')
      this.unwatch.push(
        watchStall(join(work.directory, `${role}.log`), (stall) => {
          this.stalledWith ??= { role, ...stall }
          this.failed ??= role
          this.stopOthers()
        }),
      )
    // Keep rejection observed while startup waits; all results are collected in settle.
    void Promise.allSettled([copy.task])
    this.copies.push(copy)
    return copy
  }

  /** Stops the others as the copy's end calls for (endStops). */
  private ended(role: string, result: ProcessView): void {
    if (this.stoppedAt !== undefined) return
    const stop = endStops(this.work, role, result)
    if (stop !== 'none') this.failed ??= role
    if (stop === 'now') this.stopOthers()
    else if (stop === 'grace')
      this.grace ??= setTimeout(() => {
        this.stopOthers()
      }, 30_000)
  }

  private stopOthers(): void {
    this.stoppedAt ??= Date.now()
    this.controller.abort()
  }

  /** Waits for the host's ready line, failing as not started past the startup's seconds. */
  private async waitForReady(host: Readonly<Copy>): Promise<void> {
    const { work } = this
    const pattern = new RegExp(work.network.hostReadyPattern, 'u')
    try {
      await waitForLog(join(work.directory, 'host.log'), pattern, {
        signal: this.controller.signal,
        timeoutMs: startupOf(work) * 1000,
        ended: () => host.ended,
      })
    } catch (error) {
      if (!(error instanceof ToolError && error.code === 'WAIT_TIMEOUT')) throw error
      throw new ToolError(
        'HOST_NOT_READY',
        `The host didn't start within ${startupOf(work)} s: it never logged the ready line /${work.network.hostReadyPattern}/, so its peers never started. A start this slow is the machine's load or a hung launch, not the scenario's budget: rerun it, or read host.log for where it hung.`,
        error.details,
        { retryable: true },
      )
    }
  }

  private async waitForLate(host: Readonly<Copy>, late: string): Promise<void> {
    const { work } = this
    try {
      await waitForLog(join(work.directory, 'host.log'), new RegExp(late, 'u'), {
        signal: this.controller.signal,
        timeoutMs: work.recipe.lateWait * 1000,
        ended: () => host.ended,
      })
    } catch (error) {
      if (!(error instanceof ToolError && error.code === 'WAIT_TIMEOUT')) throw error
      const risk = lateJoinerRisk(work.recipe, work.network.peersFlag)
      throw new ToolError(
        'LATE_MARKER_TIMEOUT',
        `The host never logged the late marker /${late}/ within ${work.recipe.lateWait} s, so the late joiner never started${risk === null ? '' : `: ${risk}`}.`,
      )
    }
  }

  /** Whether the copy was stopped because another failed first. */
  private stopped(copy: Readonly<Copy>): boolean {
    return (
      this.failed !== undefined &&
      copy.role !== this.failed &&
      this.stoppedAt !== undefined &&
      copy.endedAt >= this.stoppedAt
    )
  }

  private async report(copy: Readonly<Copy>): Promise<unknown> {
    const stopped = `stopped after ${this.failed} failed`
    try {
      const report = analyzeCopy(await copy.task, this.work.network.seedPattern) as { ok: boolean }
      return {
        role: copy.role,
        ...report,
        ...(this.stopped(copy) && !report.ok ? { stopped } : {}),
      }
    } catch (error) {
      const failed = this.failed ?? ''
      return {
        role: copy.role,
        ok: false,
        ...(this.stopped(copy) || (failed !== '' && copy.role !== failed)
          ? { stopped }
          : { error: String(error) }),
        log: join(this.work.directory, `${copy.role}.log`),
      }
    }
  }
}

// Runs inside one private namespace. Host and peers share loopback; other jobs cannot join them.
export async function scenarioWorker(
  work: ScenarioWork,
  env: Environment,
  signal: AbortSignal,
): Promise<unknown> {
  const group = new CopyGroup(work, env)
  const abort = () => {
    group.controller.abort()
  }
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) group.controller.abort()
  let failure = ''
  try {
    await group.play()
  } catch (error) {
    failure = group.failure(error)
  } finally {
    await group.settle()
    signal.removeEventListener('abort', abort)
  }
  const copies = await group.reports()
  const { stalled } = group
  return {
    copies,
    ...(failure === '' ? {} : { error: failure }),
    ...(stalled === undefined ? {} : { stall: stalled }),
  }
}
