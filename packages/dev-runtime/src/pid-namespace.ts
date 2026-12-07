// The pid namespace a process runs in. A run started from a sandbox, or escalated out of one, sees
// other processes than its caller: a pid recorded in one namespace names nothing, or another
// process, in the other, so job and child records keep the namespace they were written in.

import { statSync } from 'node:fs'

let namespace: string | undefined

/**
 * This process's pid namespace as namespaces(7) identifies one, the device and inode of
 * /proc/self/ns/pid (`4:4026531836`); empty where it can't be read.
 */
export function pidNamespace(): string {
  if (namespace === undefined)
    try {
      const { dev, ino } = statSync('/proc/self/ns/pid')
      namespace = `${dev}:${ino}`
    } catch {
      namespace = ''
    }
  return namespace
}
