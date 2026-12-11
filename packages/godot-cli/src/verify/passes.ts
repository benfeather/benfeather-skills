// The passes a gate or scenario run already gave, kept by what its verdict depends on: the git tree
// it judged and what outside that tree decides a verdict (the engine, the toolkit when the tree
// lacks it, the options that pick the steps). A rerun on the same key returns the earlier pass,
// naming its job, instead of checking the same tree again.

import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { join, resolve, sep } from 'node:path'

import {
  atomicJson,
  cleanEnv,
  readJson,
  ToolError,
  type Workspace,
  jobDirectory,
} from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { toolRoot } from '../entry-point.ts'
import type { Context } from '../core/operations.ts'
import { pinnedTree } from '../core/pinned-sources.ts'
import { onPath } from '../core/on-path.ts'

/** What a pass's verdict depends on: equal keys judge the same thing. */
export interface PassKey {
  readonly operation: string
  /** The git tree judged: the index's under staged, else the checkout's files as they stand. */
  readonly tree: string
  /** The engine binary's real path, size and modification time, or `unavailable`. */
  readonly engine: string
  /** A hash of the toolkit's files when the tree does not hold them, else null. */
  readonly toolkit: string | null
  /** The options that change which steps run, or what they check. */
  readonly options: unknown
  /**
   * Set on a run started on pinned sources (merge's checks), where Godot sees the tree's files
   * alone: a pass the checkout's folders gave, what git ignores in them included, is no pass here.
   */
  readonly pinned?: true
}

/** An earlier pass on the same key: the job that gave it, when it finished, and what it returned. */
export interface EarlierPass {
  readonly job: string
  readonly at: string
  readonly tree: string
  readonly data?: unknown
}

/** At most this many passes are kept a checkout; the oldest go first. */
const keptPasses = 500

/**
 * Git's output in the checkout, on the given index; undefined when it fails.
 * @param ws - The checkout.
 * @param args - The arguments.
 * @param index - Whether it reads the index git was given.
 * @returns Git's output in the checkout, on the given index.
 */
export function gitTree(
  ws: Workspace,
  args: readonly string[],
  index?: string,
): string | undefined {
  const env = { ...cleanEnv(), ...(index === undefined ? {} : { GIT_INDEX_FILE: index }) }
  const proc = Bun.spawnSync(['git', ...args], {
    cwd: ws.root,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return proc.exitCode === 0 ? proc.stdout.toString().trim() : undefined
}

/**
 * The git tree of what the checkout holds: every tracked and untracked file git doesn't ignore, as
 * they stand, written through a temporary index. Undefined without git.
 * @param ws - The checkout.
 * @returns The git tree of what the checkout holds.
 */
export function checkoutTree(ws: Workspace): string | undefined {
  if (ws.gitRoot === null) return undefined
  const real = gitTree(ws, ['rev-parse', '--git-path', 'index'])
  const dir = join(ws.state, 'passes')
  mkdirSync(dir, { recursive: true })
  const index = join(dir, `index-${randomUUID()}`)
  try {
    // A copy of the real index keeps its stat cache, so only changed files are hashed again. It
    // keeps the index's time too (floored, never later): git hashes again an entry no older than
    // its index, as a file rewritten at the same size in that second, and a newer copy would trust
    // the entry's stale stat and give the tree as staged. The time is read before the copy, so an
    // index rewritten meanwhile only makes the copy look older, which hashes more again.
    if (real !== undefined && existsSync(resolve(ws.root, real))) {
      const source = resolve(ws.root, real)
      const written = new Date(Math.floor(statSync(source).mtimeMs))
      copyFileSync(source, index)
      utimesSync(index, written, written)
    }
    const added = gitTree(ws, ['add', '-A'], index)
    return added === undefined ? undefined : gitTree(ws, ['write-tree'], index)
  } finally {
    rmSync(index, { force: true })
  }
}

/**
 * The engine's binary as it stands: its real path (a Nix store path names its version), size and
 * modification time, which a new Godot changes; `unavailable` when it isn't found. Godot itself is
 * not started, so a gate that runs none never does.
 * @param ws - The checkout.
 * @param env - The environment it runs under.
 * @returns The engine's binary as it stands.
 */
function engineIdentity(ws: Workspace, env: Readonly<Record<string, string | undefined>>) {
  const executable = env['GODOT'] ?? config(ws).engine.executable
  const found = onPath(executable, env, ws.root)
  if (found === null) return 'unavailable'
  const real = realpathSync(found)
  const { size, mtimeMs } = statSync(real)
  return `${real} ${size} ${mtimeMs}`
}

/**
 * Every file under a folder, but node_modules and dot-folders, sorted.
 * @param root - The root folder.
 * @param dir - The folder.
 * @returns Every file under a folder, but node_modules and dot-folders, sorted.
 */
function walkFiles(root: string, dir = ''): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true })
    .filter((entry) => entry.name !== 'node_modules' && !entry.name.startsWith('.'))
    .flatMap((entry) => {
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      return entry.isDirectory() ? walkFiles(root, path) : [path]
    })
    .toSorted()
}

/**
 * Null when the checkout holds the toolkit (its tree covers it), else a hash of its files.
 * @param root - The root folder.
 * @param toolkit - The toolkit.
 * @returns The text, or none.
 */
export function toolkitRevision(root: string, toolkit = toolRoot): string | null {
  if (toolkit === root || toolkit.startsWith(root + sep)) return null
  const hash = createHash('sha256')
  for (const path of walkFiles(toolkit)) hash.update(path).update(readFileSync(join(toolkit, path)))
  return hash.digest('hex')
}

/**
 * The key of the checkout as it stands, for an operation run with these options; undefined without
 * git.
 * @param ctx - The operation's context.
 * @param operation - The operation.
 * @param options - Its options.
 * @param tree - The tree.
 * @returns The key of the checkout as it stands, for an operation run with these options.
 */
export function passKey(
  ctx: Context,
  operation: string,
  options: unknown,
  tree = checkoutTree(ctx.ws),
): PassKey | undefined {
  if (tree === undefined) return undefined
  const pinned = pinnedTree(ctx.env)
  if (pinned !== undefined && pinned !== tree)
    throw new ToolError(
      'PINNED_TREE_MISMATCH',
      `This run was started to judge tree ${pinned}, but the checkout's files make ${tree}: commit or remove what differs, then run merge check, or land.sh, again.`,
      { pinned, tree },
    )
  return treePassKey(ctx, operation, tree, options)
}

/**
 * The key of a given git tree, for an operation run with these options in the context's checkout.
 * @param ctx - The operation's context.
 * @param operation - The operation.
 * @param tree - The tree.
 * @param options - Its options.
 * @returns The key of a given git tree, for an operation run with these options in the context's
 *   checkout.
 */
export function treePassKey(
  ctx: Context,
  operation: string,
  tree: string,
  options: unknown,
): PassKey {
  const marker: Pick<PassKey, 'pinned'> = pinnedTree(ctx.env) === undefined ? {} : { pinned: true }
  return {
    operation,
    tree,
    engine: engineIdentity(ctx.ws, ctx.env),
    toolkit: toolkitRevision(ctx.ws.root),
    options,
    ...marker,
  }
}

const passFile = (ws: Workspace, key: PassKey) =>
  join(ws.state, 'passes', `${createHash('sha256').update(JSON.stringify(key)).digest('hex')}.json`)

/**
 * The earlier pass on one of the keys, the first found, while its job is still kept.
 * @param ws - The checkout.
 * @param keys - The keys.
 * @returns The earlier pass on one of the keys, the first found, while its job is still kept.
 */
export function earlierPass(ws: Workspace, keys: readonly PassKey[]): EarlierPass | undefined {
  for (const key of keys) {
    const path = passFile(ws, key)
    if (!existsSync(path)) continue
    try {
      const pass = readJson<EarlierPass>(path)
      if (existsSync(join(jobDirectory(ws, pass.job), 'job.json'))) return pass
    } catch {
      /* A record mid-write or malformed is no pass. */
    }
  }
  return undefined
}

/**
 * Drops the oldest passes past the limit.
 * @param ws - The checkout.
 */
function prunePasses(ws: Workspace): void {
  const dir = join(ws.state, 'passes')
  const passes = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ path: join(dir, name), at: statSync(join(dir, name)).mtimeMs }))
  if (passes.length <= keptPasses) return
  for (const pass of passes.toSorted((a, b) => b.at - a.at).slice(keptPasses))
    rmSync(pass.path, { force: true })
}

/**
 * Keeps a pass on the key, given by the context's job, unless the checkout's tree changed while it
 * ran: then the pass judged no one tree.
 * @param ctx - The operation's context.
 * @param key - The key.
 * @param data - The data.
 * @param judgedTree - The judged tree.
 * @returns Whether it does.
 */
export function keepPass(
  ctx: Context,
  key: PassKey,
  data?: unknown,
  judgedTree = checkoutTree(ctx.ws),
): boolean {
  if (ctx.job === undefined || judgedTree !== key.tree) return false
  // A pinned run's Godot played the pinned tree, whatever tree the key was made again for.
  if (key.pinned === true && pinnedTree(ctx.env) !== key.tree) return false
  const pass: EarlierPass = {
    job: ctx.job.record.id,
    at: new Date().toISOString(),
    tree: key.tree,
    ...(data === undefined ? {} : { data }),
  }
  atomicJson(passFile(ctx.ws, key), pass)
  prunePasses(ctx.ws)
  return true
}
