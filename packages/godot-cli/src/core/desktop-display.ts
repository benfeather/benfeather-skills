import { readdirSync, statSync, type Stats } from 'node:fs'
import { join } from 'node:path'

/** The sockets in `folder` whose names `pattern` matches, each with its stat; none if it's gone. */
function socketsIn(folder: string, pattern: RegExp): { name: string; stat: Stats }[] {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  return names
    .filter((name) => pattern.test(name))
    .map((name) => ({ name, stat: statSync(join(folder, name), { throwIfNoEntry: false }) }))
    .filter((entry): entry is { name: string; stat: Stats } => entry.stat?.isSocket() === true)
}

/**
 * The desktop session's display, found from its sockets, for a caller whose environment names none
 * (an agent's shell or an MCP server started outside the session): the newest Wayland socket in the
 * runtime folder, as a compositor started later replaces an older session's, else the lowest X
 * display, the desktop's own, below the private ones Xvfb runs take.
 *
 * @param runtime - The session's XDG_RUNTIME_DIR
 * @param x11 - The folder holding X's sockets
 * @returns The variables that select it, or none when no socket is there
 */
export function desktopDisplay(
  runtime: string,
  x11 = '/tmp/.X11-unix',
): Readonly<Record<string, string>> {
  const wayland = socketsIn(runtime, /^wayland-\d+$/u).toSorted(
    (a, b) => b.stat.mtimeMs - a.stat.mtimeMs,
  )[0]
  if (wayland) return { XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: wayland.name }
  const x = socketsIn(x11, /^X\d+$/u)
    .map((entry) => Number(entry.name.slice(1)))
    .toSorted((a, b) => a - b)[0]
  return x === undefined ? {} : { DISPLAY: `:${x}` }
}
