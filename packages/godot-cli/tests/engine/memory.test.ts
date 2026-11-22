// Engine memory: the watchdog that stops a run past its limit, the systemd scope that backs it and
// the memory floor's settings (the floor's wait is engine-floor.test.ts).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { join } from 'node:path'

import {
  memoryVerdict,
  runMemory,
  type ProcessMemory,
  memoryScope,
  scopeCeiling,
  scopeVerdict,
  run,
} from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import '../../src/registry.ts'
import { execute } from '../../src/core/operations.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fixture, isolation, defined } from '../support/fixtures.ts'

const mb = 2 ** 20
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** A fixture with the stand-in engine as GODOT and engine.memoryGB set by GODOT_DEV_MEMORY_GB. */
function withEngine(memoryGB: string, profile: object = {}) {
  const f = fixture({ 'steady.gd': 'extends SceneTree\n', 'grows.gd': 'extends SceneTree\n' })
  cleanup.push(f.close)
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', ...profile }))
  process.env['GODOT'] = fakeEngine(f.ws.root)
  process.env['GODOT_DEV_MEMORY_GB'] = memoryGB
  cleanup.push(() => {
    delete process.env['GODOT']
    delete process.env['GODOT_DEV_MEMORY_GB']
  })
  return f
}

/** The machine's real memory floor, which the test setup turns off, for the tests of the floor. */
function realFloor(): void {
  const off = process.env['GODOT_DEV_MEMORY_FLOOR_GB']
  delete process.env['GODOT_DEV_MEMORY_FLOOR_GB']
  cleanup.push(() => {
    if (off !== undefined) process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = off
  })
}

const forward = (script: string) => ['--headless', '--path', '.', '-s', `res://${script}`]

it.skipIf(!isolation)(
  'an engine run that grows past engine.memoryGB is stopped and fails MEMORY_LIMIT naming it',
  async () => {
    const f = withEngine('1')
    const result = await execute('engine run', { forward: forward('grows.gd') }, f.ws.root)
    expect(result.error?.code).toBe('MEMORY_LIMIT')
    expect(result.error?.message).toMatch(/held 1\.\d+ GB resident, over its limit of 1 GB/u)
    expect(result.error?.details).toMatchObject({ processLimitGB: 1 })
    const { rssGB } = defined(result.error).details as { rssGB: number }
    // Stopped within a poll or two of the limit, short of the 2 GB it would have taken.
    expect(rssGB).toBeLessThan(1.25)
  },
  60_000,
)

it.skipIf(!isolation)(
  'an engine run that stays under engine.memoryGB passes',
  async () => {
    const f = withEngine('0.25')
    const result = await execute('engine run', { forward: forward('steady.gd') }, f.ws.root)
    expect(result.error).toBeNull()
    expect((result.data as { output: string }).output).toContain('held 64 MB')
  },
  60_000,
)

it('an engine.memoryFloorGB over the machine’s RAM fails before the run starts, naming it, as no wait could meet it', async () => {
  realFloor()
  const f = withEngine('6', { engine: { memoryFloorGB: 1_000_000 } })
  const result = await execute('engine run', { forward: forward('steady.gd') }, f.ws.root)
  expect(result.error).toMatchObject({ code: 'MEMORY_FLOOR_UNREACHABLE', retryable: false })
  expect(result.error?.message).toContain('engine.memoryFloorGB in godot-dev.json')
  expect(result.jobId).toBeNull()
})

it('GODOT_DEV_MEMORY_FLOOR_GB sets the floor for one run over engine.memoryFloorGB', async () => {
  const f = withEngine('6', { engine: { memoryFloorGB: 0 } })
  process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = '1000000'
  cleanup.push(() => {
    process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = '0'
  })
  const result = await execute('engine run', { forward: forward('steady.gd') }, f.ws.root)
  expect(result.error).toMatchObject({ code: 'MEMORY_FLOOR_UNREACHABLE', retryable: false })
  expect(result.error?.message).toContain('GODOT_DEV_MEMORY_FLOOR_GB in the environment')
})

it('doctor reports the memory available, its floor and the limit with its source', async () => {
  realFloor()
  const f = withEngine('3.5')
  const result = await execute('doctor', {}, f.ws.root)
  const { memory } = (result.data as { safeguards: { memory: Record<string, unknown> } }).safeguards
  expect(memory).toMatchObject({ floorGB: 4, processLimitGB: 3.5, source: 'GODOT_DEV_MEMORY_GB' })
  expect(memory['availableGB']).toBeGreaterThan(0)
  expect(['systemd', 'watchdog only']).toContain(memory['scope'])
})

const entry = (pid: number, rssMB: number): ProcessMemory => ({
  pid,
  pgid: pid,
  rssBytes: rssMB * mb,
  command: ['godot', '--log-file', `/jobs/x/role${pid}.godot.log`, '--headless'],
})

it('the verdict names the biggest process, past its own limit or the run’s total', () => {
  const limit = {
    processBytes: 500 * mb,
    totalBytes: 1000 * mb,
    claimBytes: 1000 * mb,
    setting: 'engine.memoryGB',
    owner: 'godot-dev',
  }
  expect(memoryVerdict([entry(1, 400), entry(2, 450)], limit)).toBeUndefined()
  const one = memoryVerdict([entry(1, 400), entry(2, 600)], limit)
  expect(one?.message).toContain('godot (pid 2, role2.godot.log) held 0.59 GB resident')
  expect(one?.message).toContain('over its limit of 0.49 GB a process')
  const total = memoryVerdict([entry(1, 450), entry(2, 480), entry(3, 300)], limit)
  expect(total?.message).toContain('pid 2')
  expect(total?.message).toContain("the run's 3 processes held 1.2 GB, over their limit of 0.98 GB")
})

/** A Bun script that starts `children` detached processes, each holding `each` MB, and waits. */
function parentOfHolders(children: number, each: number): string[] {
  const hold = `const b = Buffer.alloc(${each} * 2 ** 20, 1); await Bun.sleep(30000); b[0]`
  const spawn = `for (let i = 0; i < ${children}; i++) Bun.spawn([process.execPath, '-e', ${JSON.stringify(hold)}], { detached: true, stdio: ['ignore', 'ignore', 'ignore'] }); await Bun.sleep(30000)`
  return [process.execPath, '-e', spawn]
}

it('the watchdog sums descendants in groups of their own and stops them all', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const seen: number[] = []
  const command = parentOfHolders(2, 100)
  const running = run(command, {
    cwd: f.ws.root,
    timeoutMs: 20_000,
    memory: {
      processBytes: 1000 * mb,
      totalBytes: 150 * mb,
      claimBytes: 150 * mb,
      setting: 'engine.memoryGB',
      owner: 'godot-dev',
    },
  })
  // Note the children while they live, to check they're gone after.
  const watch = setInterval(() => {
    const child = runMemory(process.pid).filter((p) => p.command.join(' ').includes('Buffer'))
    seen.push(...child.map((p) => p.pid).filter((pid) => !seen.includes(pid)))
  }, 50)
  await expect(running).rejects.toThrow('over their limit of 0.15 GB together')
  clearInterval(watch)
  await expect(running).rejects.toMatchObject({ code: 'MEMORY_LIMIT' })
  await Bun.sleep(2000)
  const alive = seen.filter((pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  })
  expect(alive).toEqual([])
})

const scoped =
  memoryScope(['true'], {
    processBytes: mb,
    totalBytes: mb,
    claimBytes: mb,
    setting: 'engine.memoryGB',
    owner: 'godot-dev',
  })[0] === 'systemd-run'

it('without a limit a command goes in no scope', () => {
  expect(memoryScope(['godot', '--headless'])).toEqual(['godot', '--headless'])
})

const scopeLimit = {
  processBytes: 64 * mb,
  totalBytes: 64 * mb,
  claimBytes: 64 * mb,
  setting: 'engine.memoryGB',
  owner: 'godot-dev',
}

/**
 * ScopeVerdict of a scope whose stand-in systemctl shows `shown` (its Result and MemoryPeak), with
 * a MemoryMax of 80 MB, and the calls it made.
 */
function verdictOf(shown: string) {
  const f = fixture()
  cleanup.push(f.close)
  const bin = join(f.ws.root, 'bin')
  const calls = join(bin, 'calls')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'systemctl'),
    `#!/bin/sh\necho "$*" >> '${calls}'\nif [ "$2" = show ]; then printf '${shown}'; fi\n`,
    { mode: 0o755 },
  )
  const env = { ...process.env, PATH: `${bin}:${defined(process.env['PATH'])}` }
  const unit = 'godot-dev-test-1'
  const command = [
    'systemd-run',
    '--user',
    '--scope',
    `--unit=${unit}`,
    '-p',
    `MemoryMax=${80 * mb}`,
  ]
  const error = scopeVerdict([...command, '--', 'true'], scopeLimit, env)
  return { error, calls: readFileSync(calls, 'utf8'), unit }
}

it('reads a scope that ended in oom-kill at its MemoryMax as MEMORY_LIMIT there, and clears it', () => {
  const { error, calls, unit } = verdictOf(`Result=oom-kill\\nMemoryPeak=${80 * mb}\\n`)
  expect(error?.code).toBe('MEMORY_LIMIT')
  expect(error?.message).toContain(
    "The kernel killed the run at its systemd scope's MemoryMax of 0.08 GB",
  )
  expect(calls).toContain(`--user reset-failed ${unit}.scope`)
})

it('reads an oom-kill under the MemoryMax as the machine running out, not the scope', () => {
  const { error } = verdictOf(`MemoryPeak=${40 * mb}\\nResult=oom-kill\\n`)
  expect(error?.code).toBe('MEMORY_LIMIT')
  expect(error?.message).toContain('The machine ran out of memory before the run reached')
  expect(error?.message).toContain("system's OOM killer")
  expect(error?.details).toMatchObject({ memoryMaxGB: 0.08, memoryPeakGB: 0.04 })
})

it('names both kills when systemd keeps no MemoryPeak', () => {
  const { error } = verdictOf('Result=oom-kill\\nMemoryPeak=[not set]\\n')
  expect(error?.message).toContain('either it reached its systemd scope')
  expect(error?.message).toContain('or the machine ran out of memory first')
})

it('reads a scope that ended any other way as no verdict', () => {
  expect(verdictOf('Result=exit-code\\nMemoryPeak=1\\n').error).toBeUndefined()
})

it("caps a scope's MemoryMax at RAM less the reserve, half the RAM on a small machine", () => {
  const gib = 2 ** 30
  expect(scopeCeiling(30.5 * gib)).toBe(26.5 * gib)
  expect(scopeCeiling(6 * gib)).toBe(3 * gib)
})

it.skipIf(!scoped)(
  "an oversize limit's scope gets MemoryMax and MemoryHigh under the machine's RAM",
  () => {
    const ram = totalmem()
    const huge = { ...scopeLimit, processBytes: ram, totalBytes: 4 * ram, claimBytes: 4 * ram }
    const command = memoryScope(['true'], huge, process.env, true)
    expect(command).toContain(`MemoryMax=${scopeCeiling()}`)
    expect(command).toContain(`MemoryHigh=${scopeCeiling()}`)
    expect(scopeCeiling()).toBeLessThan(ram)
  },
)

// The real kernel kill, opt-in: every scope that ends in oom-kill makes GNOME's
// gnome-settings-daemon show an "Application Stopped" warning on the desktop (#114).
const kernelOom = scoped && process.env['GODOT_DEV_KERNEL_OOM_TEST'] === '1'

it.skipIf(!kernelOom)(
  "a run that outgrows its scope's MemoryMax faster than the watchdog looks fails MEMORY_LIMIT",
  async () => {
    const f = fixture()
    cleanup.push(f.close)
    const limit = scopeLimit
    const command = memoryScope(
      [process.execPath, '-e', 'Buffer.alloc(1024 * 2 ** 20, 1); await Bun.sleep(5000)'],
      limit,
    )
    expect(command).toContain('MemorySwapMax=0')
    expect(command).toContain(`MemoryMax=${80 * mb}`)
    const result = await run(command, { cwd: f.ws.root, timeoutMs: 20_000 })
    expect(result.exitCode).not.toBe(0)
    const error = scopeVerdict(command, limit)
    expect(error?.code).toBe('MEMORY_LIMIT')
    expect(error?.message).toContain("systemd scope's MemoryMax of 0.08 GB")
    // The failed scope is cleared, not left behind in the user manager.
    expect(scopeVerdict(command, limit)).toBeUndefined()
  },
)

it("a scenario recipe's memoryGB takes engine.memoryGB's place for its copies, under GODOT_DEV_MEMORY_GB", async () => {
  const { engineMemory } = await import('../../src/core/engine-limits.ts')
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1, engine: { memoryGB: 6 } }) })
  const gib = 2 ** 30
  vi.stubEnv('GODOT_DEV_MEMORY_GB', '')
  try {
    expect(engineMemory(f.ws, 2, { recipe: {} })).toMatchObject({
      processBytes: 6 * gib,
      setting: "the recipe's memoryGB, else engine.memoryGB, GODOT_DEV_MEMORY_GB for one run",
    })
    expect(engineMemory(f.ws, 2, { recipe: { memoryGB: 8 } })).toMatchObject({
      processBytes: 8 * gib,
      totalBytes: 16 * gib,
    })
    vi.stubEnv('GODOT_DEV_MEMORY_GB', '3')
    expect(engineMemory(f.ws, 1, { recipe: { memoryGB: 8 } })?.processBytes).toBe(3 * gib)
  } finally {
    vi.unstubAllEnvs()
  }
})

it("refuses a scenario's copies whose claim tops the whole budget, naming the recipe's fixes", async () => {
  const { engineMemory, refuseOversizeClaim } = await import('../../src/core/engine-limits.ts')
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1 }) })
  cleanup.push(f.close)
  vi.stubEnv('GODOT_DEV_MEMORY_GB', '')
  vi.stubEnv('GODOT_DEV_MEMORY_BUDGET_GB', '26.51')
  cleanup.push(() => vi.unstubAllEnvs())
  const drawn = engineMemory(f.ws, 4, { recipe: { memoryGB: 8 }, claim: 'drawn' })
  const refusal = (() => {
    try {
      refuseOversizeClaim(drawn, { copies: 4, headlessClients: false })
      return undefined
    } catch (error) {
      return error as { code: string; message: string; details: unknown }
    }
  })()
  expect(refusal?.code).toBe('MEMORY_OVER_BUDGET')
  expect(refusal?.message).toContain('claim 32 GB of engine memory')
  expect(refusal?.message).toContain("more than the machine's whole 26.51 GB budget")
  expect(refusal?.message).toContain("set the recipe's headlessClients")
  expect(refusal?.message).toContain('lower its memoryGB')
  expect(refusal?.details).toEqual({ claimGB: 32, budgetGB: 26.51, copies: 4 })
  // A run already headless past its host has one fix left.
  expect(() => refuseOversizeClaim(drawn, { copies: 4, headlessClients: true })).toThrow(
    /To fit, lower the recipe's memoryGB\.$/u,
  )
  // A claim that fits, a single process over the budget and admission off all go ahead.
  const fits = engineMemory(f.ws, 3, { recipe: { memoryGB: 8 }, claim: 'drawn' })
  expect(() => refuseOversizeClaim(fits, { copies: 3, headlessClients: false })).not.toThrow()
  const alone = engineMemory(f.ws, 1, { recipe: { memoryGB: 40 }, claim: 'drawn' })
  expect(() => refuseOversizeClaim(alone, { copies: 1, headlessClients: false })).not.toThrow()
  vi.stubEnv('GODOT_DEV_MEMORY_BUDGET_GB', '0')
  expect(() => refuseOversizeClaim(drawn, { copies: 4, headlessClients: false })).not.toThrow()
})
