import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { freemem } from 'node:os'
import { join } from 'node:path'

import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { expect, it, vi } from 'vitest'

import { availableBytes } from '../src/memory.ts'
import { darwinAvailableBytes, vmStatAvailableBytes } from '../src/vm-stat.ts'
import { checkout } from './fixtures.ts'
import { onPlatform } from './platform.ts'

const recorded = readFileSync(new URL('fixtures/vm-stat-arm64.txt', import.meta.url), 'utf8')

it("reads a Mac's available memory from vm_stat, and none where it fails or is missing", () => {
  const { ws, close } = checkout()
  const vmStat = join(ws.root, 'vm_stat')
  writeFileSync(join(ws.root, 'recorded.txt'), recorded)
  writeFileSync(vmStat, `#!/bin/sh\ncat '${join(ws.root, 'recorded.txt')}'\n`)
  chmodSync(vmStat, 0o755)
  expect(darwinAvailableBytes([vmStat])).toBe(vmStatAvailableBytes(recorded))
  expect(darwinAvailableBytes(['false'])).toBeUndefined()
  expect(darwinAvailableBytes(['/nonexistent/vm_stat'])).toBeUndefined()
  close()
})

it("reads Linux's MemAvailable, and the runtime's free memory where it can't", async () => {
  const { ws, close } = checkout()
  const meminfo = join(ws.root, 'meminfo')
  writeFileSync(meminfo, 'MemTotal:       32000000 kB\nMemAvailable:   1000 kB\n')
  expect(await onPlatform('linux', () => availableBytes(meminfo))).toBe(1000 * 1024)
  writeFileSync(meminfo, 'MemTotal:       32000000 kB\n')
  expect(await onPlatform('linux', () => availableBytes(meminfo))).toBeGreaterThan(0)
  expect(await onPlatform('linux', () => availableBytes(join(ws.root, 'none')))).toBeGreaterThan(0)
  expect(await onPlatform('freebsd', () => availableBytes())).toBeGreaterThan(0)
  close()
})

it("reads a Mac's through vm_stat, and the runtime's free memory where vm_stat can't run", async () => {
  const withVmStat = await freshLoad(() => {
    vi.doMock('../src/vm-stat.ts', () => ({ darwinAvailableBytes: () => 7 }))
    return import('../src/memory.ts')
  })
  expect(await onPlatform('darwin', () => withVmStat.availableBytes())).toBe(7)
  const without = await freshLoad(() => {
    vi.doMock('../src/vm-stat.ts', () => ({ darwinAvailableBytes: () => undefined }))
    return import('../src/memory.ts')
  })
  const free = await onPlatform('darwin', () => without.availableBytes())
  expect(Math.abs(free - freemem())).toBeLessThan(2 ** 30)
  vi.doUnmock('../src/vm-stat.ts')
})
