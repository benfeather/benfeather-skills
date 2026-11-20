// Where the image commands find the images they read, and put the image they write.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import { ToolError } from 'dev-runtime'

import { readablePath, writablePath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'

/**
 * The project's user:// folder, where its runs save user data (a scenario's shots, given no --out):
 * Godot's app_userdata folder for the project's config/name.
 */
function userFolder(ctx: Context): string {
  const settings = join(ctx.ws.root, 'project.godot')
  const name = existsSync(settings)
    ? (/^config\/name="(.*)"$/mu.exec(readFileSync(settings, 'utf8'))?.[1] ?? '')
    : ''
  const home = ctx.env['HOME'] ?? homedir()
  const data =
    process.platform === 'darwin'
      ? join(home, 'Library/Application Support/Godot')
      : join(ctx.env['XDG_DATA_HOME'] ?? join(home, '.local/share'), 'godot')
  return join(data, 'app_userdata', name.replaceAll(/[\\/:*?"<>|]/gu, '_'))
}

const within = (folder: string, path: string) => path.startsWith(folder + sep)

/** An existing image by user:// path or absolute path in the project's user:// folder, else null. */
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

const shellRelative = (path: string) => !isAbsolute(path) && !/^(?:user|res):\/\//u.test(path)

/**
 * Where a relative path is taken from: the shell's directory, as its globs are, when it lies in the
 * checkout, as it does for the CLI, which finds the checkout from it; else (job start, the MCP
 * server, a caller naming another checkout) the checkout's root.
 */
function shellDirectory(ctx: Context): string {
  const here = process.cwd()
  return here === ctx.ws.root || within(ctx.ws.root, here) ? here : ctx.ws.root
}

/**
 * A path as the shell names it, given back relative to the checkout when it lies in it, so a
 * worktree still finds one only the main checkout's .tmp holds; else absolute.
 */
function fromShell(ctx: Context, path: string): string {
  if (!shellRelative(path)) return path
  const full = resolve(shellDirectory(ctx), path)
  return within(ctx.ws.root, full) ? relative(ctx.ws.root, full) : full
}

/** What a refusal names: the path as given, as resolved, and the places it was checked against. */
type Refusal = Readonly<{ path: string; given: string; places: string }>

/** Rethrows a PATH_OUTSIDE_WORKSPACE refusal naming the path as given and where it was checked. */
function refused(ctx: Context, error: unknown, refusal: Refusal): never {
  if (!(error instanceof ToolError) || error.code !== 'PATH_OUTSIDE_WORKSPACE') throw error
  const { path, given, places } = refusal
  const shell = given === path ? '' : ` (given as ${path} in ${shellDirectory(ctx)})`
  throw new ToolError(error.code, `${error.message}${shell}; checked against ${places}`)
}

/** An image's file: in the project's user:// folder, the checkout or the main checkout's .tmp. */
function imageSource(ctx: Context, path: string): string {
  const given = fromShell(ctx, path)
  const user = userImage(ctx, given)
  if (user !== null) return user
  try {
    return readablePath(ctx.ws, given)
  } catch (error) {
    return refused(ctx, error, {
      path,
      given,
      places: `this checkout (${ctx.ws.root}), the main checkout's .tmp (${join(ctx.ws.mainRoot, '.tmp')}) and the project's user:// folder (${userFolder(ctx)})`,
    })
  }
}

/**
 * Where an image command writes: a path in this checkout or, from a worktree, under the main
 * checkout's .tmp, with a relative one taken from the shell's directory.
 *
 * @throws PATH_OUTSIDE_WORKSPACE naming the path and the checkout, when it lies in neither.
 */
export function imageOutput(ctx: Context, path: string): string {
  const given = fromShell(ctx, path)
  try {
    return writablePath(ctx.ws, given)
  } catch (error) {
    return refused(ctx, error, { path, given, places: `this checkout (${ctx.ws.root})` })
  }
}

/**
 * An image argument's file and its tile label (after the =, when the whole isn't a file). An image
 * may lie in the checkout, in the project's user:// folder or, from a worktree, under the main
 * checkout's .tmp; a relative path is taken from the shell's directory.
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
