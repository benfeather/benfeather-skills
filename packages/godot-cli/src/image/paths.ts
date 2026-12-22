// Where the image commands find the images they read.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { readablePath } from '../core/context.ts'
import { godotDataEnvironment, godotDataRoot } from '../core/godot-data.ts'
import type { Context } from '../core/operations.ts'
import { fromShell, shellNote } from '../core/shell-path.ts'

/**
 * The project's user:// folder, where its runs save user data: Godot's app_userdata folder for the
 * project's config/name. A scenario's plays each have a folder of their own instead.
 * @param ctx - The operation's context.
 * @returns The project's user:// folder, where its runs save user data.
 */
function userFolder(ctx: Context): string {
  const settings = join(ctx.ws.root, 'project.godot')
  const name = existsSync(settings)
    ? (/^config\/name="(.*)"$/mu.exec(readFileSync(settings, 'utf8'))?.[1] ?? '')
    : ''
  const data = join(
    godotDataRoot(godotDataEnvironment(ctx.ws)),
    process.platform === 'darwin' ? 'Godot' : 'godot',
  )
  return join(data, 'app_userdata', name.replaceAll(/[\\/:*?"<>|]/gu, '_'))
}

const within = (folder: string, path: string) => path.startsWith(folder + sep)

/**
 * An existing image by user:// path or absolute path in the project's user:// folder, else null.
 * @param ctx - The operation's context.
 * @param path - The path.
 * @returns An existing image by user:// path or absolute path in the project's user:// folder, else
 *   null.
 */
function userImage(ctx: Context, path: string): string | null {
  const folder = userFolder(ctx)
  const user = path.startsWith('user://')
  const full = user ? resolve(folder, path.slice('user://'.length)) : resolve(path)
  if (!user && !(isAbsolute(path) && within(folder, full))) return null
  if (!within(folder, full))
    throw new ToolError('PATH_OUTSIDE_WORKSPACE', `Path is outside the user:// folder: ${path}`)
  if (!existsSync(full)) throw new ToolError('FILE_NOT_FOUND', `No file ${path} (${full})`)
  if (!within(realpathSync(folder), realpathSync(full)))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside the user:// folder: ${path}`,
    )
  return full
}

/**
 * Rethrows a PATH_OUTSIDE_WORKSPACE refusal, which names the roots it was checked against, with the
 * path as the shell gave it and anywhere else it was looked for.
 * @param ctx - The operation's context.
 * @param error - The error.
 * @param path - The path.
 * @param also - The also.
 */
function refused(ctx: Context, error: unknown, path: string, also: string): never {
  if (!(error instanceof ToolError) || error.code !== 'PATH_OUTSIDE_WORKSPACE') throw error
  throw new ToolError(error.code, `${error.message}${shellNote(ctx.ws, path)}${also}`)
}

/**
 * An image's file: in the project's user:// folder, or where readablePath reads.
 * @param ctx - The operation's context.
 * @param path - The path.
 * @returns An image's file.
 */
function imageSource(ctx: Context, path: string): string {
  const given = fromShell(ctx.ws, path)
  const user = userImage(ctx, given)
  if (user !== null) return user
  try {
    return readablePath(ctx.ws, given)
  } catch (error) {
    return refused(ctx, error, path, `; nor in the project's user:// folder (${userFolder(ctx)})`)
  }
}

/**
 * An image argument's file and its tile label (after the =, when the whole isn't a file). An image
 * may lie in the project's user:// folder or where readablePath reads: this checkout or, from a
 * worktree, the main checkout or one holding it. A relative path is taken from the shell's
 * directory.
 * @param ctx - The operation's context.
 * @param argument - The argument.
 * @returns An image argument's file and its tile label.
 */
export function imageArgument(ctx: Context, argument: string): { source: string; label: string } {
  const find = (path: string) => {
    try {
      return imageSource(ctx, path)
    } catch {
      return null
    }
  }
  const whole = find(argument)
  if (whole !== null) return { source: whole, label: '' }
  for (let at = argument.indexOf('='); at !== -1; at = argument.indexOf('=', at + 1)) {
    const source = find(argument.slice(0, at))
    if (source !== null) return { source, label: argument.slice(at + 1) }
  }
  // Neither: name what is wrong with the whole argument.
  return { source: imageSource(ctx, argument), label: '' }
}
