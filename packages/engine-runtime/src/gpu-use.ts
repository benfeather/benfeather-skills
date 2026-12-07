// Whether a run draws on the graphics card, seen from the device files its processes hold open:
// a headless Blender rendering through EEVEE or Workbench opens /dev/nvidia0 and a DRI render node,
// while one rendering through Cycles on the CPU opens neither. Linux only.

import { readdirSync, readlinkSync } from 'node:fs'

const gpuDevice = /^\/dev\/(?:nvidia\d|dri\/renderD\d|kfd$)/u

/**
 * Whether any of `pids` holds a GPU device open, as `proc` (/proc) shows; false where it can't tell.
 * @param pids - The processes.
 * @param proc - The proc filesystem.
 * @returns Whether one holds a GPU.
 */
export function holdsGpu(pids: readonly number[], proc = '/proc'): boolean {
  if (process.platform !== 'linux') return false
  return pids.some((pid) => {
    try {
      return readdirSync(`${proc}/${pid}/fd`).some((fd) => {
        try {
          return gpuDevice.test(readlinkSync(`${proc}/${pid}/fd/${fd}`))
        } catch {
          // Closed while it was read.
          return false
        }
      })
    } catch {
      // Exited, or another user's.
      return false
    }
  })
}
