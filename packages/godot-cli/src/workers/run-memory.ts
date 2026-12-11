// What a scenario run's memory came to, measured as it ran: its biggest process's peak, a mixed
// play's drawn host and headless clients apart, and the limit it ran under.

import { gigabytes, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { godotArgs } from '../core/godot-args.ts'
import type { ScenarioWork } from '../scenario/copies.ts'

/**
 * What a run's memory came to: the most one of its processes held resident (its biggest copy's, as
 * a copy is the most any of them holds; a mixed play's drawn host's), the most one of its headless
 * copies held when its host drew (a mixed play, whose clients claim their own way's peak), and the
 * per-process limit it ran under.
 */
export interface RunMemory {
  readonly peakGB: number
  readonly headlessPeakGB?: number
  readonly limitGB: number
}

/**
 * What a mixed run's Godot copies held at most, apart by how they drew: its drawn host's, and its
 * headless clients'. Undefined for a run whose copies all draw one way.
 * @param work - The work.
 * @param peaks - The peaks.
 * @returns What a mixed run's Godot copies held at most, apart by how they drew.
 */
export function mixedPeaks(
  work: Pick<ScenarioWork, 'render' | 'headlessClients'>,
  peaks: NonNullable<ProcessResult['usage']>['processPeaks'],
): Readonly<{ drawn: number | undefined; headless: number | undefined }> | undefined {
  if (work.render === 'headless' || work.headlessClients !== true) return undefined
  const most = (headless: boolean) => {
    const held = peaks
      .filter(({ command }) => command.includes('--path'))
      .filter(({ command }) => godotArgs(command.slice(1)).headless === headless)
      .map(({ peakBytes }) => peakBytes)
    return held.length === 0 ? undefined : Math.max(...held)
  }
  return { drawn: most(false), headless: most(true) }
}

/**
 * What `result` measured of the run's memory, under `limitBytes` a process.
 * @param work - The work.
 * @param result - The result.
 * @param limitBytes - The limit bytes.
 * @returns What `result` measured of the run's memory, under `limitBytes` a process.
 */
export function runMemory(
  work: ScenarioWork,
  result: ProcessResult,
  limitBytes: number | undefined,
): RunMemory | undefined {
  const usage = result.usage
  if (usage === undefined || limitBytes === undefined) return undefined
  const mixed = mixedPeaks(work, usage.processPeaks)
  return {
    peakGB: gigabytes(mixed?.drawn ?? usage.peakProcessBytes),
    ...(mixed?.headless === undefined ? {} : { headlessPeakGB: gigabytes(mixed.headless) }),
    limitGB: gigabytes(limitBytes),
  }
}
