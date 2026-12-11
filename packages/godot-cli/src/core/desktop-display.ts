import { readdirSync, readFileSync, statSync, type Stats } from 'node:fs'
import { createConnection } from 'node:net'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'

/** A socket file found in a folder, with its stat. */
type Socket = Readonly<{ name: string; stat: Stats }>

// How long a socket may take to accept: a live compositor accepts at once.
/** Where X keeps its displays' sockets; their lock files sit in its parent. */
export const x11Sockets = '/tmp/.X11-unix'

/**
 * The sockets in `folder` whose names `pattern` matches, each with its stat; none if it's gone.
 * @param folder - The folder.
 * @param pattern - The pattern.
 * @returns The sockets in `folder` whose names `pattern` matches, each with its stat.
 */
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

/**
 * Whether something listens on the socket at `path`: a compositor that died leaves its file.
 * @param path - The path.
 * @returns Whether something listens on the socket at `path`.
 */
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
  })
}

/**
 * Whether X display `number` is an Xvfb's, as its lock file names the server's pid. Under a /proc
 * mounted hidepid, another user's Xvfb can't be read, so it counts as a desktop.
 * @param x11 - The X11 display.
 * @param number - The number.
 * @returns Whether X display `number` is an Xvfb's, as its lock file names the server's pid.
 */
function virtual(x11: string, number: number): boolean {
  try {
    const pid = readFileSync(join(dirname(x11), `.X${number}-lock`), 'utf8').trim()
    return readFileSync(`/proc/${pid}/comm`, 'utf8').trim() === 'Xvfb'
  } catch {
    return false
  }
}

/**
 * The first of `names` in `folder` whose socket accepts a connection, if any.
 * @param folder - The folder.
 * @param names - The names.
 * @returns The first of `names` in `folder` whose socket accepts a connection, if any.
 */
async function firstLive(folder: string, names: readonly string[]): Promise<string | undefined> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- the first live socket in order wins
  for (const name of names) if (await accepts(join(folder, name))) return name
  return undefined
}

/**
 * The desktop session's display, found from its sockets, for a caller whose environment names none
 * (an agent's shell or an MCP server started outside the session): the newest Wayland socket in the
 * runtime folder that accepts a connection, as a compositor started later replaces an older
 * session's, else the lowest X display that accepts and no Xvfb holds (godot-cli's private displays
 * are Xvfb's). The X fallback sets no XAUTHORITY: a plain X session's default `~/.Xauthority`
 * applies, and an Xwayland desktop is reached through its Wayland socket first.
 *
 * @param runtime - The session's XDG_RUNTIME_DIR
 * @param x11 - The folder holding X's sockets; X's lock files sit in its parent
 * @returns The variables that select it, or none when no display is there
 */
export async function desktopDisplay(
  runtime: string,
  x11: string,
): Promise<Readonly<Record<string, string>>> {
  const newestFirst = socketsIn(runtime, /^wayland-\d+$/u)
    .toSorted((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    .map((socket) => socket.name)
  const wayland = await firstLive(runtime, newestFirst)
  if (wayland !== undefined) return { XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: wayland }
  const lowestFirst = socketsIn(x11, /^X\d+$/u)
    .map((socket) => Number(socket.name.slice(1)))
    .filter((number) => !virtual(x11, number))
    .toSorted((a, b) => a - b)
  const x = await firstLive(
    x11,
    lowestFirst.map((number) => `X${number}`),
  )
  return x === undefined ? {} : { DISPLAY: `:${x.slice(1)}` }
}

/**
 * `env`, with the desktop session's display filled in from its sockets when it names none, so a
 * window opens on the live session (see desktopDisplay).
 *
 * @param env - The caller's environment
 * @param x11 - The folder holding X's sockets
 * @returns The environment, with WAYLAND_DISPLAY or DISPLAY set when a live socket was found
 */
export async function desktopEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  x11: string,
): Promise<Record<string, string | undefined>> {
  if ((env['DISPLAY'] ?? '') !== '' || (env['WAYLAND_DISPLAY'] ?? '') !== '') return { ...env }
  const runtime = env['XDG_RUNTIME_DIR'] ?? `/run/user/${userInfo().uid}`
  return { ...env, ...(await desktopDisplay(runtime, x11)) }
}
