import { softwareStallLimits } from './software-stall-limits.ts'

/** Why a run stopped when `role`, drawn in software, logged the hitch `line` before its first step. */
export function stallMessage(role: string, line: string): string {
  const { hitchMs, countsMs, totalMs } = softwareStallLimits
  return `${role} stalled drawing in software before its first step, logging "${line}": a second frame over ${hitchMs / 1000} s, or frames of ${countsMs / 1000} s or more summing over ${totalMs / 1000} s, so the run was stopped rather than left to time out. Software rendering suits small scenes only: play a large level with --render gpu (with --wait <s> long enough for the GPU queue).`
}
