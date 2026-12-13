// Which frames of a walk scene walk samples: those its contact sheets show and its stretch and hole
// detectors read. Every Nth frame, or a frame each X metres moved or `turn` degrees turned.
import { distance } from './camera-aim.ts'
import type { WalkFrame } from './walk-path.ts'

/** Degrees the camera turns, under the metre stride, before another frame is sampled. */
export const strideTurn = 30

/** How a walk is sampled: every Nth frame, or by metres moved (and strideTurn degrees turned). */
export type Sampling = Readonly<{ every: number } | { stride: number }>

/**
 * The indices of the sampled frames: each cut, then every Nth frame, or each frame at least the
 * stride's metres from, or strideTurn degrees turned from, the last one sampled.
 * @param frames - The walk's frames.
 * @param sampling - How to sample.
 * @returns The sampled frames' indices, ascending.
 */
export function sampleFrames(frames: readonly WalkFrame[], sampling: Sampling): number[] {
  const picked: number[] = []
  let last: WalkFrame | undefined
  for (const frame of frames) {
    if (frame.cut || last === undefined || due(frame, last, sampling)) {
      picked.push(frame.index)
      last = frame
    }
  }
  return picked
}

function due(frame: WalkFrame, last: WalkFrame, sampling: Sampling): boolean {
  if ('every' in sampling) return (frame.index - last.index) % sampling.every === 0
  const turned = Math.abs(frame.yaw - last.yaw) + Math.abs(frame.pitch - last.pitch)
  return distance(frame.at, last.at) >= sampling.stride || turned >= strideTurn
}
