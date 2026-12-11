// A worktree's editor binds its debugger, debug adapter and language server to three ports no other
// editor holds. Two worktrees can start editors in the same second, before either has bound its
// ports, so a probe alone would hand both the same set: each set is reserved, under a machine-wide
// lock, for the editor process that takes it, and lapses when that process ends.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'

import {
  atomicJson,
  readJson,
  ToolError,
  type Workspace,
  alive,
  mutex,
  poolDirectory,
} from '@benfeather-skills/engine-runtime'

import type { Context } from '../core/operations.ts'

/** The ports Godot's editor binds besides the MCP bridge's, which default to 6005–6007. */
export interface EditorPorts {
  readonly debug: number
  readonly dap: number
  readonly lsp: number
}

// 100 sets of three ports, clear of the main editor's (6005–6007, 6550–6585) and the game's.
const portBase = 6600
const portSets = 100

/**
 * Whether nothing listens on the port, on the loopback address or on every address.
 * @param port - The port.
 * @returns Whether nothing listens on the port, on the loopback address or on every address.
 */
async function portFree(port: number): Promise<boolean> {
  for (const host of ['127.0.0.1', '0.0.0.0']) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- binding one port on both hosts at once would collide
    const free = await new Promise<boolean>((resolve) => {
      const server = createServer()
      server.once('error', () => {
        resolve(false)
      })
      server.listen({ port, host, exclusive: true }, () => {
        server.close(() => {
          resolve(true)
        })
      })
    })
    if (!free) return false
  }
  return true
}

/** A set of ports an editor holds: the managed process that runs it, and its checkout. */
interface Reservation {
  readonly pid: number
  readonly identity: string
  readonly root: string
}

/**
 * Where worktree editors reserve their port sets, one `<first port>.json` each: machine-wide,
 * beside the Godot slot pools (ENGINE_RUNTIME_STATE_DIR moves both).
 * @param ws - The checkout.
 * @returns Where worktree editors reserve their port sets, one `<first port>.json` each.
 */
function reservationDirectory(ws: Workspace): string {
  return join(dirname(poolDirectory(ws)), 'editor-ports')
}

/**
 * The first ports of the sets live editors reserve, dropping those whose editor has gone.
 * @param directory - The directory.
 * @returns The first ports of the sets live editors reserve, dropping those whose editor has gone.
 */
function reservedSets(directory: string): Set<number> {
  const held = new Set<number>()
  for (const name of readdirSync(directory).filter((n) => /^\d+\.json$/u.test(n))) {
    const path = join(directory, name)
    try {
      const { pid, identity } = readJson<Reservation>(path)
      if (alive(pid, identity)) held.add(Math.trunc(Number(name.slice(0, -5))))
      else rmSync(path, { force: true })
    } catch {
      rmSync(path, { force: true })
    }
  }
  return held
}

/**
 * Three ports no reservation holds and nothing listens on, from a set chosen by the path.
 * @param ws - The checkout.
 * @param reserved - The reserved.
 * @returns The editor ports.
 */
async function freeSet(ws: Workspace, reserved: ReadonlySet<number>): Promise<EditorPorts> {
  const seed = createHash('sha256').update(ws.root).digest().readUInt32BE(0) % portSets
  for (let i = 0; i < portSets; i++) {
    const first = portBase + ((seed + i) % portSets) * 3
    if (reserved.has(first)) continue
    const ports = [first, first + 1, first + 2]
    // oxlint-disable-next-line eslint/no-await-in-loop -- the first free set in order wins
    if ((await Promise.all(ports.map((port) => portFree(port)))).every(Boolean))
      return { debug: first, dap: first + 1, lsp: first + 2 }
  }
  throw new ToolError(
    'EDITOR_PORTS_UNAVAILABLE',
    `No free set of editor ports between ${portBase} and ${portBase + portSets * 3 - 1}.`,
    { reservations: reservationDirectory(ws) },
  )
}

/**
 * Starts a worktree editor on three ports of its own. Under a machine-wide lock it picks a set no
 * live editor has reserved and nothing listens on, starts the editor with `start`, and reserves the
 * set for that editor's process, so two worktrees starting at once never take the same set while
 * neither editor has bound its ports yet. A reservation lapses when its process ends.
 * @param ctx - The operation's context.
 * @param start - The start.
 * @returns What it gives.
 */
export async function withEditorPorts<T extends { pid: number; identity: string }>(
  ctx: Context,
  start: (ports: EditorPorts) => T,
): Promise<T & { ports: EditorPorts }> {
  const directory = reservationDirectory(ctx.ws)
  mkdirSync(directory, { recursive: true })
  const release = await mutex(join(directory, 'lock'), 'editor ports', ctx.signal)
  try {
    const ports = await freeSet(ctx.ws, reservedSets(directory))
    const started = start(ports)
    const reservation: Reservation = {
      pid: started.pid,
      identity: started.identity,
      root: ctx.ws.root,
    }
    atomicJson(join(directory, `${ports.debug}.json`), reservation)
    return { ...started, ports }
  } finally {
    release()
  }
}

/**
 * Drops the checkout's port reservations, once its editor has been stopped.
 * @param ws - The checkout.
 */
export function releaseEditorPorts(ws: Workspace): void {
  const directory = reservationDirectory(ws)
  if (!existsSync(directory)) return
  for (const name of readdirSync(directory).filter((n) => /^\d+\.json$/u.test(n))) {
    const path = join(directory, name)
    try {
      if (readJson<Reservation>(path).root === ws.root) rmSync(path, { force: true })
    } catch {
      rmSync(path, { force: true })
    }
  }
}

/**
 * The arguments that bind an editor's debugger, debug adapter and language server to its ports.
 * @param ports - The ports.
 * @returns The arguments that bind an editor's debugger, debug adapter and language server to its
 *   ports.
 */
export function portArguments(ports: EditorPorts): string[] {
  return [
    '--debug-server',
    `tcp://127.0.0.1:${ports.debug}`,
    '--dap-port',
    String(ports.dap),
    '--lsp-port',
    String(ports.lsp),
  ]
}
