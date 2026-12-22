import type { Environment } from './visuals.ts'

/** The display servers a drawn run may draw on: X11 (a private Xvfb) or Wayland (a headless sway). */
export const displays = ['x11', 'wayland'] as const
/** One of displays. */
export type Display = (typeof displays)[number]

/** A private display's server: how withDisplay starts it, what its clients get, and its cleanup. */
export type DisplayServer = Readonly<{
  /** The server's program, as failures name it. */
  name: string
  /** Its command line; once ready, it prints one line on stdout that names its display. */
  command: readonly [string, ...string[]]
  /** The server's own environment. */
  env: Environment
  /** Told the server's process once it has started; none when nothing needs it. */
  started?: (pid: number) => void
  /** The variables a client sets to draw on it, given the line it printed. */
  client: (ready: string) => Environment
  /** Removes what the server was given to run in, once it has stopped; none when it needs none. */
  close?: () => void
}>
