// An output: the file or folder an operation writes where its caller asked. The one
// place that decides which checkouts may be written and whether an existing output is replaced
// (freely under a .tmp/ folder, elsewhere only with --overwrite).
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { checkoutRoots, requireUnder } from '../core/context.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { fromShell, shellNote } from '../core/shell-path.ts'

/** --overwrite: replace an output that exists outside a .tmp/ folder, which is otherwise kept. */
export const overwriteField = z
  .boolean()
  .default(false)
  .describe(
    'Replace an existing output outside a .tmp/ folder (a file, or files in an output folder); false refuses it with OUTPUT_EXISTS. Under a .tmp/ folder an output is always replaced.',
  )

/** What an operation asks to write, and how the caller named it. */
export type OutputRequest = Readonly<{
  /** The path as the caller gave it (a res:// path too); none writes `name` in the job's folder. */
  asked: string | undefined
  /**
   * A file output's default name, written inside a folder the caller names; a folder's name in the
   * job's folder.
   */
  name: string
  /**
   * A file, or a folder the operation writes its files into. A file asked as a folder (ending in /,
   * an existing folder, or a path with no extension) takes `name` inside it.
   */
  kind: 'file' | 'folder'
  /** Whether the call passed --overwrite. */
  overwrite: boolean
  /** Where a relative path is taken from: the checkout's root, unless the shell's directory. */
  relativeTo?: 'checkout' | 'shell'
  /**
   * For an output a record keeps (merge's evidence): the paths earlier runs wrote, the only
   * existing ones replaced wherever they lie, and the step that frees another.
   */
  owned?: Readonly<{ paths: readonly string[]; fix: string }>
}>

const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true

/**
 * The path a file output asked as a folder writes: its default name inside.
 * @param full - The full path.
 * @param asked - What was asked for.
 * @param name - The name.
 * @returns The path a file output asked as a folder writes.
 */
function fileIn(full: string, asked: string, name: string): string {
  const folder = /[\\/]$/u.test(asked) || isFolder(full) || extname(full) === ''
  return folder ? join(full, name) : full
}

/**
 * How a refusal names the asked path: as given, and where a relative one was taken from.
 * @param ws - The checkout.
 * @param request - The request.
 * @param asked - What was asked for.
 * @returns How a refusal names the asked path.
 */
function said(ws: Workspace, request: OutputRequest, asked: string): string {
  if (request.relativeTo === 'shell') return `${asked}${shellNote(ws, asked)}`
  return isAbsolute(asked)
    ? asked
    : `${asked} (a relative path is taken from the checkout's root, ${ws.root})`
}

/**
 * The checkouts an output may lie in: this one anywhere and, from a worktree, the .tmp of the main
 * checkout or of a checkout holding this one, where a coordinator's brief asks for sheets and
 * shots. The rest of those checkouts is theirs to change.
 * @param ws - The checkout.
 * @returns The checkouts an output may lie in.
 */
function writableRoots(ws: Workspace) {
  const [here, ...others] = checkoutRoots(ws)
  return [
    here,
    ...others.map((root) => ({ path: join(root.path, '.tmp'), name: `${root.name}'s .tmp` })),
  ]
}

/**
 * Whether something is at the output already: a file, or a folder holding anything.
 * @param full - The full path.
 * @param kind - The kind.
 * @returns Whether something is at the output already.
 */
function occupied(full: string, kind: OutputRequest['kind']): boolean {
  if (!existsSync(full)) return false
  return kind === 'file' || readdirSync(full).length > 0
}

/**
 * Whether an output lies under a .tmp/ folder of its checkout: one in this checkout's tree, or any
 * in another checkout, where the checkout rule lets it lie only under that checkout's .tmp.
 * @param ws - The checkout.
 * @param full - The full path.
 * @returns Whether an output lies under a .tmp/ folder of its checkout.
 */
function underTmp(ws: Workspace, full: string): boolean {
  const inHere = relative(ws.root, full)
  return inHere.startsWith('..') || isAbsolute(inHere) || inHere.split(sep).includes('.tmp')
}

/**
 * Refuses to write over an existing output unless the rule allows it: one a record owns may be
 * replaced, else one under a .tmp/ folder, else one the call passed --overwrite for.
 * @param ws - The checkout.
 * @param full - The full path.
 * @param request - The request.
 * @param named - What it is named.
 */
function requireReplaceable(
  ws: Workspace,
  full: string,
  request: OutputRequest,
  named: string,
): void {
  if (request.kind === 'folder' && existsSync(full) && !isFolder(full))
    throw new ToolError(
      'OUTPUT_NOT_FOLDER',
      `${named} is a file, and this output is a folder: name a folder, new or existing.`,
    )
  if (request.overwrite || !occupied(full, request.kind)) return
  const { owned } = request
  if (owned !== undefined) {
    if (owned.paths.includes(full)) return
    throw new ToolError(
      'OUTPUT_EXISTS',
      `${named} exists, and no earlier run wrote it, so it is kept: ${owned.fix}.`,
    )
  }
  if (underTmp(ws, full)) return
  throw new ToolError(
    'OUTPUT_EXISTS',
    request.kind === 'file'
      ? `${named} exists outside a .tmp/ folder, so it is kept: pass --overwrite to replace it, or name a new path or one under .tmp/.`
      : `${named} holds files outside a .tmp/ folder, so they are kept: pass --overwrite to write among them, or name an empty or new folder, or one under .tmp/.`,
  )
}

/**
 * The absolute path to write an output at, its folder (or, for a folder output, itself) created. A
 * path asked is resolved (a file asked as a folder takes its default name inside), must lie where
 * outputs may be written, and must not replace an existing output the rule keeps; none asked is the
 * job's folder.
 *
 * @param ctx - The checkout, and the job whose folder holds an output no path was asked for.
 * @param request - The path asked and how to treat it.
 * @returns The final path, which the operation's result names.
 * @throws ToolError PATH_OUTSIDE_WORKSPACE for a path outside the writable checkouts, OUTPUT_EXISTS
 *   for an output the rule keeps, OUTPUT_NOT_FOLDER for a folder output asked at a file; each names
 *   the fix.
 */
export function outputPath(ctx: Pick<Context, 'ws' | 'job'>, request: OutputRequest): string {
  const { asked, kind, name } = request
  if (asked === undefined) {
    const own = join(jobOf(ctx).directory, name)
    mkdirSync(kind === 'folder' ? own : dirname(own), { recursive: true })
    return own
  }
  const bare = asked.replace(/^res:\/\//u, '')
  const given = request.relativeTo === 'shell' ? fromShell(ctx.ws, bare) : bare
  const resolved = resolve(ctx.ws.root, given)
  const full = kind === 'file' ? fileIn(resolved, asked, name) : resolved
  const named = said(ctx.ws, request, asked)
  requireUnder(full, writableRoots(ctx.ws), { path: named, fix: 'name a path under one of them' })
  requireReplaceable(ctx.ws, full, request, full === resolved ? named : `${full} (in ${named})`)
  mkdirSync(kind === 'folder' ? full : dirname(full), { recursive: true })
  return full
}
