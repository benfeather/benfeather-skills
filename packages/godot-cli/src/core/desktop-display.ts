import { readdirSync, readFileSync, statSync, type Stats } from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, join } from 'node:path'

/** A socket file found in a folder, with its stat. */
type Socket = Readonly<{ name: string; stat: Stats }>

// How long a socket may take to accept: a live compositor accepts at once.
const CONNECT_MS = 1_000

/** The sockets in `folder` whose names `pattern` matches, each with its stat; none if it's gone. */
function socketsIn(folder: string, pattern: RegExp): Socket[] {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  return names
    .filter((name) => pattern.test(name))
    .map((name) => ({ name, stat: statSync(join(folder, name), { throwIfNoEntry: false }) }))
    .filter((entry): entry is Socket => entry.stat?.isSocket() === true)
}

/** Whether something listens on the socket at `path`: a compositor that died leaves its file. */
function accepts(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection(path)
    const settle = (live: boolean) => {
      socket.destroy()
      resolve(live)
    }
    socket.once('connect', () => {
      settle(true)
    })
    socket.once('error', () => {
      settle(false)
    })
    socket.setTimeout(CONNECT_MS, () => {
      settle(false)
    })
  })
}

/** Whether X display `number` is an Xvfb's, as its lock file names the server's pid. */
function virtual(x11: string, number: number): boolean {
  try {
    const pid = readFileSync(join(dirname(x11), `.X${number}-lock`), 'utf8').trim()
    return readFileSync(`/proc/${pid}/comm`, 'utf8').trim() === 'Xvfb'
  } catch {
    return false
  }
}

/** The newest Wayland socket in `runtime` that accepts a connection, if any. */
async function liveWayland(runtime: string): Promise<string | undefined> {
  const newestFirst = socketsIn(runtime, /^wayland-\d+$/u).toSorted(
    (a, b) => b.stat.mtimeMs - a.stat.mtimeMs,
  )
  for (const socket of newestFirst)
    if (await accepts(join(runtime, socket.name))) return socket.name
  return undefined
}

/**
 * The desktop session's display, found from its sockets, for a caller whose environment names none
 * (an agent's shell or an MCP server started outside the session): the newest Wayland socket in the
 * runtime folder that accepts a connection, as a compositor started later replaces an older
 * session's, else the lowest X display that no Xvfb holds (godot-dev's private displays are
 * Xvfb's). The X fallback sets no XAUTHORITY: a plain X session's default `~/.Xauthority` applies,
 * and an Xwayland desktop is reached through its Wayland socket first.
 *
 * @param runtime - The session's XDG_RUNTIME_DIR
 * @param x11 - The folder holding X's sockets; X's lock files sit in its parent
 * @returns The variables that select it, or none when no display is there
 */
export async function desktopDisplay(
  runtime: string,
  x11 = '/tmp/.X11-unix',
): Promise<Readonly<Record<string, string>>> {
  const wayland = await liveWayland(runtime)
  if (wayland !== undefined) return { XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: wayland }
  const x = socketsIn(x11, /^X\d+$/u)
    .map((entry) => Number(entry.name.slice(1)))
    .filter((number) => !virtual(x11, number))
    .toSorted((a, b) => a - b)[0]
  return x === undefined ? {} : { DISPLAY: `:${x}` }
}
