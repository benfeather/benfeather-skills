// The machine's processes with their command lines, folders and parents: from /proc on Linux,
// libSystem on macOS.
import { readFileSync, readdirSync, realpathSync } from 'node:fs'

import { macProcesses, type ProcessEntry } from '@benfeather-skills/engine-runtime'

/**
 * The parent's pid in a /proc stat line: the second field after the command name, which is in
 * parentheses and may hold spaces and parentheses itself.
 * @param stat - The line.
 * @returns The pid.
 */
const parentIn = (stat: string): number =>
  Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])

/**
 * Each process in Linux's /proc.
 * @param proc - Where /proc is.
 * @returns The processes.
 */
function linuxProcesses(proc: string): ProcessEntry[] {
  return readdirSync(proc)
    .filter((entry) => /^\d+$/u.test(entry))
    .flatMap((name) => {
      try {
        const command = readFileSync(`${proc}/${name}/cmdline`, 'utf8').split('\0').filter(Boolean)
        const folder = () => realpathSync(`${proc}/${name}/cwd`)
        const parent = () => parentIn(readFileSync(`${proc}/${name}/stat`, 'utf8'))
        return [{ pid: Number(name), command, folder, parent }]
      } catch {
        // Processes end while /proc is being scanned.
        return []
      }
    })
}

/**
 * The machine's processes, or null where none can be read: off Linux, without macOS's libSystem.
 * @param proc - Where Linux's /proc is.
 * @returns The processes, or null.
 */
export const processTable = (proc = '/proc'): ProcessEntry[] | null =>
  process.platform === 'linux' ? linuxProcesses(proc) : macProcesses()
