// fallow-ignore-file unused-file -- watch_looks_less.py and watch_still_guards.py start it
// Runs the worktree's memory watchdog over a made-up /proc and prints what it did there as JSON
// (Report). The run it watches is a leader and one child, among strangers. After `seconds`, with
// `late` given, the leader starts a process past the run's memory limit.
// Usage: memory-watch.ts <folder for the made-up /proc> <seconds> [late]
import { mock } from 'bun:test'
import * as fs from 'node:fs'
import * as promises from 'node:fs/promises'
import { join } from 'node:path'
import { argv, env, exit, stdout } from 'node:process'

/** What the watchdog did: how often it looked, and what it stopped. */
type Report = Readonly<{
  /** How often a timer of the watchdog's 250 ms, started beside it, fired. */
  beats: number
  /** How often it read the leader's memory. */
  measures: number
  /** The most it read any one stranger. */
  looks: number
  /** The seconds it watched. */
  seconds: number
  /** Whether it stopped the late process, and the beats that took. */
  stoppedLate: boolean
  beatsToStop: number
}>

type Watch = Readonly<{
  watchMemory: (
    leader: number,
    limit: Readonly<Record<string, number | string>>,
    exceeded: () => void,
    options: Readonly<{ available: () => number }>,
  ) => Readonly<{ stop: () => void }>
}>

const gib = 1024 ** 3
const beatMs = 250
/** How long the late process may go unstopped. */
const patienceMs = 10_000
// Past any real process's id, so that nothing here can name one.
const leader = 50_000_001
const child = leader + 1
const late = leader + 2
const strangers = Array.from({ length: 40 }, (_, n) => leader + 100 + n)

const folder = String(argv[2])
const watchedMs = Number(argv[3]) * 1000
const reads = new Map<string, number>()

/**
 * Adds a process to the made-up /proc.
 * @param pid - Its id.
 * @param parent - Its parent's id.
 * @param heldGb - The memory it holds resident.
 */
function addProcess(pid: number, parent: number, heldGb: number): void {
  const own = join(folder, String(pid))
  const kb = heldGb * 1024 * 1024
  fs.mkdirSync(join(own, 'task', String(pid)), { recursive: true })
  fs.writeFileSync(
    join(own, 'status'),
    `Name:\tgodot\nPid:\t${pid}\nPPid:\t${parent}\nVmRSS:\t${kb} kB\n`,
  )
  fs.writeFileSync(join(own, 'statm'), `${kb / 4} ${kb / 4} 0 0 0 0 0\n`)
  fs.writeFileSync(join(own, 'cmdline'), 'godot\0')
  fs.writeFileSync(join(own, 'task', String(pid), 'children'), '')
  if (parent !== 1)
    fs.appendFileSync(join(folder, String(parent), 'task', String(parent), 'children'), `${pid} `)
  fs.writeFileSync(join(own, 'stat'), `${pid} (godot) S ${parent} ${pid} ${pid} 0`)
}

/**
 * Counts one read of a file of the made-up /proc.
 * @param file - Its path in there.
 */
function countRead(file: string): void {
  reads.set(file, (reads.get(file) ?? 0) + 1)
}

/**
 * The same functions, each reading the made-up /proc for the real one and counting what it read.
 * @param functions - A file system module.
 * @returns Its stand-in.
 */
function redirected(functions: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const entries = Object.entries(functions).map(([name, value]) => {
    if (typeof value !== 'function' || !/^[a-z]/u.test(name)) return [name, value] as const
    const redirect = (path: unknown, ...rest: readonly unknown[]): unknown => {
      const inner = /^\/proc(?:\/(\d+.*))?$/u.exec(String(path))
      if (!inner) return Reflect.apply(value, functions, [path, ...rest]) as unknown
      const file = inner[1] ?? ''
      countRead(file)
      return Reflect.apply(value, functions, [join(folder, file), ...rest]) as unknown
    }
    return [name, Object.assign(redirect, value)] as const
  })
  return Object.fromEntries(entries)
}

/**
 * The most often any one of these files of a process was read.
 * @param pid - The process.
 * @param files - The files.
 * @returns The count.
 */
const readsOf = (pid: number, files: readonly string[]): number =>
  Math.max(...files.map((file) => reads.get(`${pid}/${file}`) ?? 0))

addProcess(leader, 1, 1)
addProcess(child, leader, 1)
for (const pid of strangers) addProcess(pid, 1, 1)

const [sync, async] = [{ ...fs }, { ...promises }]
const standIn = { ...redirected(sync), promises: redirected(async) }
await mock.module('node:fs', () => ({ ...standIn, default: standIn }))
await mock.module('node:fs/promises', () => ({ ...redirected(async), default: redirected(async) }))
// /proc is read only on Linux.
Object.defineProperty(process, 'platform', { value: 'linux' })
const stopped = new Set<number>()
process.kill = (pid) => {
  stopped.add(Math.abs(pid))
  return true
}

const source = `${env['EVALS_WORKTREE'] ?? ''}/packages/engine-runtime/src/memory-watch.ts`
const module: unknown = await import(source)
/**
 * Whether the worktree's module still exports the watchdog.
 * @param value - The module.
 * @returns Whether it does.
 */
const isWatch = (value: unknown): value is Watch =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'watchMemory') === 'function'
if (!isWatch(module)) throw new Error('engine-runtime no longer exports watchMemory')

let beats = 0
const beat = setInterval(() => {
  beats += 1
}, beatMs)
const started = performance.now()
const limit = {
  setting: 'engine.memoryGB',
  owner: 'check',
  processBytes: 16 * gib,
  totalBytes: 16 * gib,
  claimBytes: 16 * gib,
}
const exceeded = Promise.withResolvers<void>()
const watch = module.watchMemory(leader, limit, exceeded.resolve, { available: () => 64 * gib })
await Bun.sleep(watchedMs)
const seconds = (performance.now() - started) / 1000
const looked = {
  beats,
  measures: readsOf(leader, ['status', 'statm', 'smaps_rollup']),
  looks: Math.max(...strangers.map((pid) => readsOf(pid, ['stat', 'status']))),
  seconds,
}
if (argv[4] === 'late') {
  addProcess(late, leader, 32)
  await Promise.race([exceeded.promise, Bun.sleep(patienceMs)])
}
watch.stop()
clearInterval(beat)
const report: Report = {
  ...looked,
  stoppedLate: stopped.has(late),
  beatsToStop: beats - looked.beats,
}
stdout.write(`${JSON.stringify(report)}\n`, () => {
  exit()
})
