// The bench's runs: gd/bench.gd played several times, each in a Godot of its own that holds the
// whole GPU, and its frames measured.
import { availableParallelism, loadavg } from 'node:os'

import { config } from '../core/config.ts'
import { valueAt } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { lensOf } from '../scene/capture-file.ts'
import { outcomeOf, rendererFact, requireStage, runStage } from '../scene/stage.ts'
import { poseRate, type BenchFile, type Clip } from './bench-file.ts'
import type { BenchInput } from './bench-input.ts'
import { measureRun, rawRun } from './measure.ts'
import type { Played } from './report.ts'

/** What each run plays: the bench file, its clips and the frame's size. */
export type Plan = Readonly<{ file: BenchFile; clips: readonly Clip[]; size: readonly number[] }>

async function playOnce(ctx: Context, input: BenchInput, plan: Plan, run: number): Promise<Played> {
  const { file, clips, size } = plan
  const job = {
    // A mode of its own for each run, so each keeps its log and its frames.
    mode: `bench-${run}`,
    size,
    clips,
    rate: poseRate,
    lens: lensOf(file),
    settle: file.settle,
    lead: { first: file.lead.first ?? 30, each: file.lead.each ?? 10 },
    warmup: file.warmup,
    states: file.states ?? [{ name: 'default' }],
  }
  const staged = await runStage(ctx, file, job, {
    runner: 'bench.gd',
    render: input.render,
    timed: true,
    timeout: input.timeout,
    // Errors are one of the bench's numbers, so none stops a run.
    allowErrors: true,
    extra: ['--resolution', '320x180', '--disable-vsync'],
  })
  requireStage(staged, 'SCENE_BENCH_FAILED', 'scene bench')
  const played = outcomeOf(staged, rawRun, 'bench.gd')
  return {
    renderer: rendererFact(staged),
    engine: played.engine,
    load: Number(valueAt(loadavg(), 0).toFixed(1)),
    cores: availableParallelism(),
    ...measureRun(played, config(ctx.ws).engine.knownErrors),
  }
}

/**
 * Plays the bench input.runs times.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param plan - What each run plays.
 * @returns What each run measured.
 */
export async function playBench(ctx: Context, input: BenchInput, plan: Plan): Promise<Played[]> {
  const runs: Played[] = []
  for (let run = 1; run <= input.runs; run += 1)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each run needs the whole GPU
    runs.push(await playOnce(ctx, input, plan, run))
  return runs
}
