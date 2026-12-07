// What each kind of Blender run held at most lately, so its next run claims that of the machine's
// engine memory rather than its whole cap: one record a checkout, keyed by the run's operation,
// script and .blend.

import { join } from 'node:path'

import {
  atomicJson,
  gigabytes,
  readJson,
  type ProcessResult,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import type { RunRequest } from './runs.ts'

/** How many of a run's latest peaks its claim is judged by: the most of them. */
const kept = 5

/** Each run's latest peaks in GB, oldest first, by runKey. */
type Peaks = Record<string, readonly number[]>

/** What identifies a kind of run: its operation, script and .blend; its arguments vary. */
export type Kind = Pick<RunRequest, 'operation' | 'script' | 'blend'>

const runKey = ({ operation, script, blend }: Kind): string =>
  JSON.stringify([operation, script, blend ?? null])

const peaksFile = (ws: Workspace): string => join(ws.state, 'run-peaks.json')

/**
 * The record, or none when it is missing or unreadable: a lost record only costs a full claim.
 * @param ws - The checkout whose state holds the record.
 * @returns Each kind's recent peaks.
 */
function readPeaks(ws: Workspace): Peaks {
  try {
    return readJson<Peaks>(peaksFile(ws))
  } catch {
    return {}
  }
}

/**
 * The most a run of this kind held resident over its latest runs, in GB; undefined for none.
 * @param ws - The checkout whose state holds the record.
 * @param kind - The kind of run.
 * @returns The peak in GB, or undefined.
 */
export function recentPeakGB(ws: Workspace, kind: Kind): number | undefined {
  const peaks = readPeaks(ws)[runKey(kind)]
  return peaks === undefined || peaks.length === 0 ? undefined : Math.max(...peaks)
}

/**
 * The peak a finished run teaches its kind's claim, in bytes: a clean run's only, as a crash or a
 * timeout says nothing about what the work needs.
 * @param result - How the run ended, and what it held.
 * @returns The peak in bytes, or undefined for a run that teaches nothing.
 */
export function learnedPeak(
  result: Pick<ProcessResult, 'exitCode' | 'timedOut'> & {
    readonly usage?: { readonly peakProcessBytes: number } | undefined
  },
): number | undefined {
  const peak = result.usage?.peakProcessBytes
  return peak !== undefined && peak > 0 && result.exitCode === 0 && !result.timedOut
    ? peak
    : undefined
}

/**
 * Records that a run of this kind held `peakBytes` at most, keeping its latest `kept`. Two runs
 * finishing at once may lose one's peak, which costs only a later run's tighter estimate.
 * @param ws - The checkout whose state holds the record.
 * @param kind - The kind of run.
 * @param peakBytes - The most the run held resident.
 */
export function recordPeak(ws: Workspace, kind: Kind, peakBytes: number): void {
  const peaks = readPeaks(ws)
  const key = runKey(kind)
  atomicJson(peaksFile(ws), {
    ...peaks,
    [key]: [...(peaks[key] ?? []), gigabytes(peakBytes)].slice(-kept),
  })
}
