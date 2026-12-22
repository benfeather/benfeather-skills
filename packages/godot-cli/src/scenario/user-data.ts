// Each play's own user:// folder, so no two plays read or write the same saves. Only the shaders
// Godot compiled are carried from play to play: a drawn play compiling them all again would start
// over a second later, on an empty level.

import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import { godotDataEnvironment, godotDataRoot } from '../core/godot-data.ts'
import type { Context } from '../core/operations.ts'
import type { Environment } from '../engine/display-process.ts'

/** A play's data folder, as the environment of its Godots names it. */
export type UserData = Environment

/** Godot's folder of compiled shaders in user://, each file named by a hash of what it was made of. */
const shaderCache = `${sep}shader_cache${sep}`

const keptShaders = ({ ws }: Pick<Context, 'ws'>): string => join(ws.state, 'scenario-shaders')

/**
 * A data folder in `directory` for one play, empty but for the shaders earlier drawn plays of the
 * checkout compiled, when it draws.
 * @param ctx - The operation's context.
 * @param directory - The play's folder.
 * @param draws - Whether any of its copies draws.
 * @returns The folder, for the play's Godots.
 */
export function userData(ctx: Pick<Context, 'ws'>, directory: string, draws: boolean): UserData {
  const data = godotDataEnvironment({ ...ctx.ws, state: directory })
  const kept = keptShaders(ctx)
  if (draws && existsSync(kept))
    cpSync(kept, godotDataRoot(data), { recursive: true, mode: constants.COPYFILE_FICLONE })
  return data
}

/**
 * Keeps the shaders a play compiled for the next (userData). Only for a play that passed: one that
 * was stopped may have left a file half written. Each is renamed into place, so a play starting
 * meanwhile copies it whole.
 * @param ctx - The operation's context.
 * @param data - The play's data folder.
 */
export function keepShaders(ctx: Pick<Context, 'ws'>, data: UserData): void {
  const root = godotDataRoot(data)
  if (!existsSync(root)) return
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name)
    const kept = join(keptShaders(ctx), relative(root, file))
    if (!entry.isFile() || !file.includes(shaderCache) || existsSync(kept)) continue
    const partial = join(ctx.ws.state, `scenario-shader-${crypto.randomUUID()}`)
    try {
      mkdirSync(dirname(kept), { recursive: true })
      copyFileSync(file, partial, constants.COPYFILE_FICLONE)
      renameSync(partial, kept)
    } finally {
      rmSync(partial, { force: true })
    }
  }
}
