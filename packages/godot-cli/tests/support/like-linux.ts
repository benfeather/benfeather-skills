// Linux as a test on another OS stands it in: its name, and the programs an engine run needs there.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'

import { onPlatform } from './platform.ts'

/** The OS the tests run on, whatever onPlatform says. */
export const hostPlatform = process.platform

// Linux's programs as engine runs use them: unshare runs the command it wraps, on this machine's
// network, and Xvfb gives a display nothing draws on.
const standIns = {
  unshare: '#!/bin/sh\nwhile [ "${1#-}" != "$1" ]; do shift; done\nexec "$@"\n',
  ip: '#!/bin/sh\n',
  Xvfb: '#!/bin/sh\necho 99\nexec sleep 600\n',
}

/**
 * What `look` returns as Linux runs it: on Linux itself, just so; elsewhere with process.platform
 * set to linux and stand-ins first on PATH for the Linux programs an engine run needs.
 * @param look - The look.
 * @returns What it returns.
 */
export async function asOnLinux<T>(look: () => Promise<T>): Promise<T> {
  if (hostPlatform === 'linux') return look()
  const bin = join(mkdtempSync(join(tmpdir(), 'linux-')), 'bin')
  mkdirSync(bin)
  for (const [name, script] of Object.entries(standIns)) {
    writeFileSync(join(bin, name), script)
    chmodSync(join(bin, name), 0o755)
  }
  const path = ownEnv()['PATH'] ?? ''
  ownEnv()['PATH'] = `${bin}:${path}`
  try {
    return await onPlatform('linux', look)
  } finally {
    ownEnv()['PATH'] = path
    rmSync(bin, { recursive: true, force: true })
  }
}
