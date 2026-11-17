import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

/** A failure an operation reports: its `code` names what the caller does next. */
export class ToolError extends Error {
  readonly code: string
  readonly details: unknown
  readonly retryable: boolean

  constructor(code: string, message: string, details: unknown = null, retryable = false) {
    super(message)
    this.name = 'ToolError'
    this.code = code
    this.details = details
    this.retryable = retryable
  }
}

/** Whether git runs this process as a commit hook: git gives its commit hooks GIT_INDEX_FILE. */
export const inCommitHook = (): boolean => Boolean(process.env['GIT_INDEX_FILE'])

// Git hooks inject repository/index variables, and a job worker its marker, which a nested job
// would answer in. Never pass them to fixture repositories or children.

export function cleanEnv(
  extra: Readonly<Record<string, string | undefined>> = {},
): Record<string, string | undefined> {
  const env = { ...process.env, ...extra }
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_PREFIX',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GODOT_DEV_JOB_MARKER',
  ])
    delete env[key]
  return env
}

export function git(root: string, args: readonly string[]): string {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd: root,
    env: cleanEnv(),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0)
    throw new ToolError('GIT_FAILED', proc.stderr.toString().trim(), {
      args,
      exitCode: proc.exitCode,
    })
  return proc.stdout.toString().trimEnd()
}

/** The path git gives `name` in the checkout's git directory (a worktree's own, or the shared one). */
export const gitPath = (root: string, name: string): string =>
  resolve(root, git(root, ['rev-parse', '--git-path', name]))

export function atomicJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomUUID()}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, path)
}

export function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch (error) {
    throw new ToolError('INVALID_JSON', `Cannot read JSON at ${path}`, String(error))
  }
}

export interface Workspace {
  readonly root: string
  readonly commonDir: string
  readonly mainRoot: string
  readonly isWorktree: boolean
  readonly state: string
  readonly hasGit: boolean
}

export function workspace(cwd = process.cwd()): Workspace {
  let project = resolve(cwd)
  while (
    !existsSync(join(project, 'project.godot')) &&
    !existsSync(join(project, '.git')) &&
    project !== dirname(project)
  )
    project = dirname(project)
  let gitRoot: string | undefined
  try {
    gitRoot = realpathSync(git(cwd, ['rev-parse', '--show-toplevel']))
  } catch {
    /* Git is optional for a Godot project. */
  }
  const root = existsSync(join(project, 'project.godot')) ? realpathSync(project) : gitRoot
  if (root === undefined || root === '')
    throw new ToolError(
      'WORKSPACE_NOT_FOUND',
      'Run inside a Godot project or Git checkout, or select one with --project PATH.',
    )
  const hasGit = gitRoot === root
  const commonDir = hasGit
    ? realpathSync(resolve(root, git(root, ['rev-parse', '--git-common-dir'])))
    : join(root, '.git')
  const mainRoot = hasGit
    ? git(root, ['worktree', 'list', '--porcelain']).split('\n')[0]?.slice('worktree '.length)
    : root
  if (mainRoot === undefined || mainRoot === '')
    throw new ToolError('WORKSPACE_NOT_FOUND', 'Git did not identify the main checkout.')
  return {
    root,
    commonDir,
    mainRoot: realpathSync(mainRoot),
    isWorktree: root !== realpathSync(mainRoot),
    state: join(root, '.tmp', 'godot-dev'),
    hasGit,
  }
}

// Validate both lexical containment and the nearest real ancestor, including new output files.
export function localPath(ws: Workspace, path: string, mustExist = false): string {
  const full = resolve(ws.root, path.replace(/^res:\/\//u, ''))
  const inside = (candidate: string) => candidate === ws.root || candidate.startsWith(ws.root + sep)
  if (!inside(full))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      isAbsolute(path)
        ? `Path is outside this checkout: ${path}`
        : `Path is outside this checkout: ${path} (a relative path is taken from the checkout's root, ${ws.root}, not the shell's directory)`,
    )
  let ancestor = full
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  if (!inside(realpathSync(ancestor)))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside this checkout: ${path}`,
    )
  if (mustExist && !existsSync(full)) throw new ToolError('FILE_NOT_FOUND', `No file ${path}`)
  return full
}

/**
 * An existing path to read: one in the checkout, or, from a worktree, one under the main checkout's
 * .tmp, where a coordinator or another agent leaves its scratch. A relative path is looked for in
 * the checkout first, then in the main checkout; an absolute one must lie in either. Write with
 * localPath, which keeps to the checkout.
 */
export function readablePath(ws: Workspace, path: string): string {
  const scratch = join(ws.mainRoot, '.tmp')
  const name = path.replace(/^res:\/\//u, '')
  const full = resolve(ws.root, name)
  const inside = full === ws.root || full.startsWith(ws.root + sep)
  // A relative path missing from a worktree may be the coordinator's, in the main checkout.
  if (inside && (existsSync(full) || isAbsolute(name) || !ws.isWorktree))
    return localPath(ws, path, true)
  const shared = isAbsolute(name) ? full : resolve(ws.mainRoot, name)
  if (!shared.startsWith(scratch + sep))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path is outside this checkout and the main checkout's .tmp: ${path}`,
    )
  if (!existsSync(shared))
    throw new ToolError(
      'FILE_NOT_FOUND',
      `No file ${path}${isAbsolute(name) ? '' : ", here or in the main checkout's .tmp"}`,
    )
  if (!realpathSync(shared).startsWith(realpathSync(scratch) + sep))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside the main checkout's .tmp: ${path}`,
    )
  return shared
}

/**
 * A path to write: one in the checkout, or, from a worktree, an absolute one under the main
 * checkout's .tmp, where a coordinator's brief asks for sheets and shots. A relative path is the
 * checkout's.
 */
export function writablePath(ws: Workspace, path: string): string {
  const scratch = join(ws.mainRoot, '.tmp')
  const full = resolve(path)
  if (!ws.isWorktree || !isAbsolute(path) || !full.startsWith(scratch + sep))
    return localPath(ws, path)
  let ancestor = full
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  if (!`${realpathSync(ancestor)}${sep}`.startsWith(realpathSync(ws.mainRoot) + sep))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside the main checkout: ${path}`,
    )
  return full
}

export function files(ws: Workspace, prefixes: readonly string[] = []): string[] {
  const ignored = (path: string) =>
    path
      .split('/')
      .some((part) =>
        ['.git', '.godot', '.tmp', '.fallow', 'node_modules', '.direnv'].includes(part),
      )
  const entries: string[] = []
  const scan = (dir: string) => {
    for (const entry of readdirSync(join(ws.root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (ignored(path)) continue
      if (entry.isDirectory()) scan(path)
      else entries.push(path)
    }
  }
  if (!ws.hasGit) scan('')
  return [
    ...new Set(
      ws.hasGit
        ? git(ws.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0')
        : entries,
    ),
  ]
    .filter(
      (p) =>
        p !== '' &&
        !ignored(p) &&
        existsSync(join(ws.root, p)) &&
        (prefixes.length === 0 || prefixes.some((prefix) => p.startsWith(prefix))),
    )
    .toSorted()
}

export function firstParty(path: string): boolean {
  return !/^(addons\/|\.agents\/|\.claude\/skills\/)/u.test(path)
}

export function changedFiles(ws: Workspace, base?: string): string[] {
  if (!ws.hasGit) return files(ws)
  let changed: string[]
  try {
    changed = git(ws.root, ['diff', '--name-only', '-z', base ?? 'HEAD']).split('\0')
  } catch {
    return files(ws)
  }
  const untracked = git(ws.root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0')
  const included = new Set(files(ws))
  return [...new Set([...changed, ...untracked])]
    .filter((p) => p !== '' && included.has(p))
    .toSorted()
}

/** What a job ran on: the revision, and a hash of every uncommitted change. */
export function provenance(ws: Workspace): unknown {
  const changed = changedFiles(ws)
  const hash = createHash('sha256')
  let head: string | null = null
  if (ws.hasGit)
    try {
      head = git(ws.root, ['rev-parse', '--verify', 'HEAD'])
      hash.update(git(ws.root, ['diff', '--binary', 'HEAD']))
    } catch {
      /* An initial commit is optional. */
    }
  for (const path of changed) {
    if (statSync(join(ws.root, path)).isFile())
      hash.update(path).update(readFileSync(join(ws.root, path)))
  }
  return {
    head,
    dirty: head === null || head === '' || changed.length > 0,
    contentHash: hash.digest('hex'),
    changedFiles: changed,
  }
}

/** Touched before each editor-bridge call, so the Bash hook can tell the editor wrote a change. */
export function editorWriteStamp(ws: Workspace): string {
  return join(ws.state, 'hooks', 'editor-write')
}
