// Which pid namespace this process sees. A run started from a sandbox, or escalated out of one,
// sees other processes than its caller: a pid recorded in one namespace names nothing, or another
// process, in the other, so records keep the namespace they were written in.

import { readlinkSync } from 'node:fs'

let current: string | undefined

/** This process's pid namespace (`pid:[4026531836]` on Linux); empty where it can't be read. */
export function pidNamespace(): string {
  if (current === undefined)
    try {
      current = readlinkSync('/proc/self/ns/pid')
    } catch {
      current = ''
    }
  return current
}
