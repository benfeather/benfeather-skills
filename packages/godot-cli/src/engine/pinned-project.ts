// The sources of a private project started on pinned sources (merge's checks): each file of one git
// tree, copied from the checkout by reflink. A reflink shares the checkout's blocks, so it costs no
// time or disk on a copy-on-write filesystem (btrfs, XFS, APFS), and it writes nowhere else: Godot
// rewriting an .import file in the project leaves the checkout's alone. The content is the
// checkout's file, never git's object, so an LFS file is the asset, not its pointer; merge proves
// the checkout holds the tree, clean, before and after each check. A filesystem with no reflinks
// gets symbolic links to the checkout's files instead, which do write through, and one warning.

import { copyFileSync, constants, existsSync, mkdirSync, readlinkSync, symlinkSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'

import { errorCode, git, ToolError } from '@benfeather-skills/engine-runtime'

import { importedIn } from '../change/place.ts'
import { pinnedTree } from '../core/pinned-sources.ts'
import { uncommittedFiles } from '../core/uncommitted.ts'

/** The checkout's top-level entries a private project never takes from it: its own or a tool's. */
const ephemeral: ReadonlySet<string> = new Set([
  '.git',
  '.tmp',
  '.godot',
  '.fallow',
  '.direnv',
  'node_modules',
  'build',
  'android',
  'override.cfg',
  'project.godot',
])

/**
 * Whether a private project leaves out the checkout's top-level entry: its own or a tool's.
 * @param entry - The entry.
 * @returns Whether a private project leaves out the checkout's top-level entry.
 */
export function leftOut(entry: string): boolean {
  if (entry === 'godot_cli_tools')
    throw new ToolError('RESERVED_PATH', 'godot_cli_tools is reserved for engine verification.')
  return ephemeral.has(entry) || entry.startsWith('.')
}

/** The errors of a reflink the filesystem can't make: no copy-on-write, or another device. */
const noReflink: ReadonlySet<string | undefined> = new Set([
  'ENOTSUP',
  'EOPNOTSUPP',
  'EXDEV',
  'EINVAL',
  'ENOSYS',
  'ENOTTY',
])

/**
 * The extensions of the files Godot's default importers take (textures, sounds, scenes, fonts, CSV
 * translations, GLSL shader files), whose import settings live in a `.import` file. A data CSV
 * carries one too, with `importer="keep"`.
 */
const imported =
  /\.(?:png|jpe?g|webp|svg|bmp|tga|exr|hdr|dds|ktx2?|wav|ogg|mp3|glb|gltf|fbx|blend|obj|dae|ttf|otf|woff2?|pfb|pfm|fnt|font|csv|glsl)$/iu

/** One source of the project: a file, a symbolic link, from a submodule or the tree itself. */
export type Source = Readonly<{
  mode: string
  /** Its path in the project, a submodule's files under the submodule's path. */
  path: string
  /** The checkout's file it is placed from. */
  from: string
}>

/** Places one source file at a path in the project. */
type PlaceFile = (from: string, to: string) => void

/**
 * Each entry of the tree in the repository at `repository`, every folder walked.
 * @param repository - The repository.
 * @param tree - The tree.
 * @returns Each entry of the tree in the repository at `repository`, every folder walked.
 */
function entries(repository: string, tree: string) {
  return git(repository, ['ls-tree', '-r', '-z', '--full-tree', tree])
    .split('\0')
    .filter((line) => line !== '')
    .map((line) => {
      // The path follows the first tab alone: a tracked path may hold a tab of its own.
      const tab = line.indexOf('\t')
      // Before it: the mode, the object's type and its name, a space apart.
      const meta = line.slice(0, tab)
      const mode = meta.slice(0, meta.indexOf(' '))
      return { mode, object: meta.slice(meta.lastIndexOf(' ') + 1), path: line.slice(tab + 1) }
    })
}

/**
 * The submodule at `path` in the checkout at `checkout`, as its gitlink pins it to `commit`.
 *
 * @param checkout - The checkout.
 * @param path - The path.
 * @param commit - The commit.
 * @returns The submodule at `path` in the checkout at `checkout`, as its gitlink pins it to
 *   `commit`.
 * @throws ToolError SUBMODULE_MOVED when it isn't checked out at the gitlink's commit,
 *   SUBMODULE_DIRTY when it holds changes or untracked files.
 */
function submodule(checkout: string, path: string, commit: string): string {
  const root = join(checkout, path)
  const head = existsSync(join(root, '.git')) ? git(root, ['rev-parse', 'HEAD']) : 'nothing'
  if (head !== commit)
    throw new ToolError(
      'SUBMODULE_MOVED',
      `The submodule ${path} holds ${head}, not the ${commit} the commit pins: run git submodule update there, then run merge check, or land.sh, again.`,
      { submodule: path, head, pinned: commit },
    )
  const files = uncommittedFiles(root)
  if (files.length > 0)
    throw new ToolError(
      'SUBMODULE_DIRTY',
      `The submodule ${path} has files its commit lacks (${files.join(', ')}), which a check would play but a landing wouldn't push: commit or delete them, then run merge check, or land.sh, again.`,
      { submodule: path, files },
    )
  return root
}

/**
 * The sources the tree at `tree` gives under `prefix`, each submodule's files among them.
 * @param checkout - The checkout.
 * @param tree - The tree.
 * @param prefix - The prefix.
 * @returns The sources the tree at `tree` gives under `prefix`, each submodule's files among them.
 */
function collect(checkout: string, tree: string, prefix: string): Source[] {
  return entries(checkout, tree).flatMap(({ mode, object, path }) => {
    if (prefix === '' && leftOut(path.replace(/\/.*/su, ''))) return []
    if (mode !== '160000') return [{ mode, path: `${prefix}${path}`, from: join(checkout, path) }]
    const root = submodule(checkout, path, object)
    return collect(root, `${object}^{tree}`, `${prefix}${path}/`)
  })
}

/**
 * The imported assets among the sources without their `.import` file: a pinned project holds the
 * tree's files alone, so Godot would import each afresh with default settings, and what loads it
 * would get none of the imports the commit relies on.
 * @param sources - The sources.
 * @returns The imported assets among the sources without their `.import` file.
 */
function missingImports(sources: readonly Source[]): string[] {
  const paths = sources.map((source) => source.path)
  const held = new Set(paths)
  const holds = (path: string) => held.has(path)
  const memo = new Map<string, boolean>()
  return paths.filter(
    (path) => imported.test(path) && !holds(`${path}.import`) && importedIn(holds, path, memo),
  )
}

/**
 * Resolves a tracked link's target as the filesystem would, against the sources alone: each
 * component in turn, through the tree's folders and its other links. Undefined for an absolute
 * target, one that leaves the project, one that reaches nothing the tree holds (an ignored or
 * untracked file of the checkout) or one that loops.
 * @param sources - The sources.
 * @returns What it gives.
 */
function linkResolver(sources: readonly Source[]): (link: Source) => string | undefined {
  const byPath = new Map(sources.map((source) => [source.path, source]))
  const folders = new Set(
    sources.flatMap((source) =>
      source.path
        .split('/')
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
    ),
  )
  const following = new Set<string>()
  /**
   * The path `target` reaches from the folder `from` ('' the project's root).
   * @param from - Where it starts.
   * @param target - The target.
   * @returns The path `target` reaches from the folder `from`.
   */
  function resolve(from: string, target: string): string | undefined {
    if (posix.isAbsolute(target)) return undefined
    let at: readonly string[] | undefined = from === '' ? [] : from.split('/')
    const parts = target.split('/')
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1
      at = step(at, part, last)
      if (at === undefined) return undefined
      if (!last && at.length > 0 && !folders.has(at.join('/'))) return undefined
    }
    return at.join('/')
  }
  /**
   * The folder (or, `last`, the file) one component `part` reaches from `at`.
   * @param at - Where it is.
   * @param part - The part.
   * @param last - The last.
   * @returns The folder.
   */
  function step(at: readonly string[], part: string, last: boolean): readonly string[] | undefined {
    if (part === '' || part === '.') return at
    if (part === '..') return at.length === 0 ? undefined : at.slice(0, -1)
    const path = [...at, part].join('/')
    const source = byPath.get(path)
    if (source?.mode === '120000') return follow(at.join('/'), path, source.from)
    return folders.has(path) || (source !== undefined && last) ? [...at, part] : undefined
  }
  /**
   * Where the tracked link at `path` in the folder `from`, read from `file`, leads; once a chain.
   * @param from - Where it starts.
   * @param path - The path.
   * @param file - The file.
   * @returns Where the tracked link at `path` in the folder `from`, read from `file`, leads.
   */
  function follow(from: string, path: string, file: string): readonly string[] | undefined {
    if (following.has(path)) return undefined
    following.add(path)
    const reached = resolve(from, readlinkSync(file))
    following.delete(path)
    if (reached === undefined) return undefined
    return reached === '' ? [] : reached.split('/')
  }
  return (link) => resolve(posix.dirname(link.path).replace(/^\.$/u, ''), readlinkSync(link.from))
}

/**
 * The tracked links that would show the project something the tree doesn't hold: an absolute
 * target, one outside the project, one naming no file or folder of the tree (an ignored or
 * untracked file of the checkout), or one that loops.
 * @param sources - The sources.
 * @returns The tracked links that would show the project something the tree doesn't hold.
 */
function strayLinks(sources: readonly Source[]): string[] {
  const resolve = linkResolver(sources)
  return sources
    .filter((source) => source.mode === '120000' && resolve(source) === undefined)
    .map((source) => `${source.path} -> ${readlinkSync(source.from)}`)
}

/**
 * The sources a pinned project on the tree at `tree` takes from the checkout at `checkout`: each
 * file and tracked link of the tree, and each submodule's as its gitlink pins it, without the
 * top-level entries a private project leaves out. Checked whole, so merge can refuse them before
 * any check, a reused pass included.
 *
 * @param checkout - The checkout.
 * @param tree - The tree.
 * @returns The sources a pinned project on the tree at `tree` takes from the checkout at
 *   `checkout`.
 * @throws ToolError IMPORT_FILE_MISSING naming every imported asset committed without its .import
 *   file; LINK_OUTSIDE_TREE naming every tracked link that leaves the tree; SUBMODULE_MOVED or
 *   SUBMODULE_DIRTY for a submodule not as its gitlink pins it.
 */
export function pinnedSources(checkout: string, tree: string): Source[] {
  const sources = collect(checkout, tree, '')
  const missing = missingImports(sources)
  if (missing.length > 0)
    throw new ToolError(
      'IMPORT_FILE_MISSING',
      `The commit holds ${missing.join(', ')} without ${missing.length === 1 ? 'its' : 'their'} .import file, so a check on it would import ${missing.length === 1 ? 'it' : 'them'} with default settings: run godot-cli import in the worktree, commit the .import files it writes, then run merge check, or land.sh, again.`,
      { files: missing },
    )
  const links = strayLinks(sources)
  if (links.length > 0)
    throw new ToolError(
      'LINK_OUTSIDE_TREE',
      `The commit holds symbolic links to what it doesn't hold (${links.join(', ')}), which would show a check files a landing doesn't push: point each at a tracked path inside the project, then run merge check, or land.sh, again.`,
      { links },
    )
  return sources
}

/**
 * Places files as reflinks of the checkout's until the filesystem refuses one, then, warned once
 * through `warn`, as links to them.
 * @param warn - The warn.
 * @returns The place file.
 */
function filePlacer(warn: (message: string) => void): PlaceFile {
  let linked = false
  return (from, to) => {
    if (!linked)
      try {
        copyFileSync(from, to, constants.COPYFILE_FICLONE_FORCE)
        return
      } catch (error) {
        const code = errorCode(error)
        if (!noReflink.has(code)) throw error
        linked = true
        warn(
          `the private project links its sources to the checkout, as the filesystem can't reflink them (${code}): a file Godot rewrites there changes the checkout's too`,
        )
      }
    symlinkSync(from, to)
  }
}

/**
 * Fills the private project at `project`, in a run started on pinned sources, with the tree's
 * sources (pinnedSources) as the checkout at `checkout` holds them: each a reflink of the
 * checkout's file (or a link to it where the filesystem has no reflinks, warned once through
 * `warn`), a tracked symbolic link made again as a link. Ignored and untracked files never enter
 * it.
 *
 * @param project - The project.
 * @param run - The run.
 * @param warn - The warn.
 * @returns False, having placed nothing, in a run on the checkout as it stands.
 * @throws ToolError as pinnedSources does.
 */
export function fillPinned(
  project: string,
  run: Readonly<{ checkout: string; env: Readonly<Record<string, string | undefined>> }>,
  warn: (message: string) => void,
): boolean {
  const tree = pinnedTree(run.env)
  if (tree === undefined) return false
  const placeFile = filePlacer(warn)
  const folders = new Set([project])
  for (const source of pinnedSources(run.checkout, tree)) {
    const target = join(project, source.path)
    const folder = dirname(target)
    if (!folders.has(folder)) mkdirSync(folder, { recursive: true })
    folders.add(folder)
    if (source.mode === '120000') symlinkSync(readlinkSync(source.from), target)
    else placeFile(source.from, target)
  }
  return true
}
