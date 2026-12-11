// The staged gate's own import cache, kept between gates: Godot's cache as the last staged tree left
// it, and the content times that tree's files had (content-time.ts). Its records are of files a
// staged tree held, never the working tree's, so a time it vouches for is one the gate gave itself.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { alive, processIdentity, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { copyImportCache } from '../import/copy-import-cache.ts'
import { importCachePaths } from '../import/import-cache-paths.ts'
import type { CheckoutTree } from './checkout-tree.ts'
import type { ContentTime } from './content-time.ts'
import { stampContentTimes } from './stamp-content-times.ts'

/**
 * Where a checkout keeps its staged cache, under its state.
 * @param ws - The checkout.
 * @returns Where a checkout keeps its staged cache, under its state.
 */
const cacheBase = (ws: Workspace): string => join(ws.state, 'staged-cache')

// The published cache; every other entry is one gate's, named `<pid>-<identity>-…`.
const current = 'current'
const manifestName = 'content-times.json'

/**
 * A name for this gate's own entry under the cache's folder.
 * @param role - The role.
 * @returns A name for this gate's own entry under the cache's folder.
 */
const own = (role: string): string => `${process.pid}-${processIdentity(process.pid)}-${role}`

/**
 * Removes the entries under the cache's folder of gates that have ended.
 * @param base - The base.
 */
function sweep(base: string): void {
  for (const name of readdirSync(base)) {
    if (name === current) continue
    const [pid, identity] = name.split('-')
    if (!alive(Number(pid), identity)) rmSync(join(base, name), { recursive: true, force: true })
  }
}

/** The content times of one tree's files, by path. */
type ContentTimes = ReadonlyMap<string, ContentTime>

// What publishStagedCache writes: each path's content time.
const manifest = z.record(z.string(), z.object({ key: z.string(), time: z.number() }).readonly())

/**
 * The content times a manifest lists; none when it is missing or invalid, so nothing is reused.
 * @param file - The file.
 * @returns The content times a manifest lists.
 */
function readManifest(file: string): ContentTimes {
  try {
    const parsed = manifest.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    return new Map(parsed.success ? Object.entries(parsed.data) : [])
  } catch {
    return new Map()
  }
}

/** An import cache this gate alone holds until it places it in its tree. */
type HeldCache = Readonly<{
  /** The folder whose `.godot` holds the cache, when it has one. */
  root: string
  /** The content times the cache's records were made at; none for a copy of the checkout's. */
  times: ContentTimes
  /** The published staged cache, which goes back unchanged should the tree never take it. */
  published: boolean
}>

/**
 * Takes the published staged cache for this gate alone, or else copies the reusable parts of the
 * checkout's (copyImportCache), so the records the tree's times are set against stay as read.
 * @param ws - The checkout.
 * @returns The held cache.
 */
function holdCache(ws: Workspace): HeldCache {
  const base = cacheBase(ws)
  mkdirSync(base, { recursive: true })
  sweep(base)
  const root = join(base, own('held'))
  rmSync(root, { recursive: true, force: true })
  try {
    // A rename claims it atomically: a gate that loses the race finds none.
    renameSync(join(base, current), root)
    return { root, times: readManifest(join(root, manifestName)), published: true }
  } catch {
    mkdirSync(root, { recursive: true })
    if (lstatSync(join(ws.root, '.godot'), { throwIfNoEntry: false })?.isDirectory() === true)
      copyImportCache(ws.root, root)
    return { root, times: new Map(), published: false }
  }
}

/**
 * Moves a held cache into the tree at `dir` as its `.godot`, copying it where a move can't go.
 * @param held - What is held.
 * @param dir - The folder.
 */
function placeCache(held: HeldCache, dir: string): void {
  const from = join(held.root, '.godot')
  if (!existsSync(from)) return
  try {
    renameSync(from, join(dir, '.godot'))
  } catch {
    // The tree tracks a `.godot` of its own, which the cache's parts go into, as a copy would.
    mkdirSync(join(dir, '.godot'), { recursive: true })
    copyImportCache(held.root, dir)
  }
}

/**
 * Ends this gate's hold on a cache: a published one its tree never took goes back as it was, unless
 * another gate published meanwhile, and the rest goes.
 * @param held - What is held.
 */
function releaseCache(held: HeldCache): void {
  try {
    if (held.published && existsSync(join(held.root, '.godot')))
      renameSync(held.root, join(dirname(held.root), current))
  } catch {
    // Another gate's cache stands; this one goes.
  }
  rmSync(held.root, { recursive: true, force: true })
}

/**
 * Publishes the import cache in the tree at `dir` as the staged cache, with the content times its
 * files were given, moving each reusable part (importCachePaths) out of the tree. A cache another
 * gate published meanwhile stays, and this one goes with the tree.
 * @param ws - The checkout.
 * @param dir - The folder.
 * @param times - The times.
 */
function publishStagedCache(ws: Workspace, dir: string, times: ContentTimes): void {
  if (!existsSync(join(dir, '.godot'))) return
  const base = cacheBase(ws)
  const staging = join(base, own('new'))
  try {
    for (const path of [importCachePaths.directory, ...importCachePaths.files]) {
      if (!existsSync(join(dir, path))) continue
      mkdirSync(dirname(join(staging, path)), { recursive: true })
      renameSync(join(dir, path), join(staging, path))
    }
    mkdirSync(staging, { recursive: true })
    writeFileSync(join(staging, manifestName), JSON.stringify(Object.fromEntries(times)))
    renameSync(staging, join(base, current))
  } catch {
    // Publishing is an optimisation: what is left here, the next gate's sweep takes.
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

/**
 * One gate's turn with the staged cache, each step in this order: `settle` gives the checked-out
 * files their content times against the cache held for the gate (stampContentTimes), `place` puts
 * that cache in the tree, `vouched` lists the files that kept their times, and `end`, however the
 * gate ended, publishes the tree's cache, unless `dropCache` ran, and lets go of what is still
 * held.
 */
export type CacheTurn = Readonly<{
  settle: CheckoutTree['settle']
  place: () => void
  vouched: () => ReadonlyMap<string, number>
  dropCache: () => void
  end: () => void
}>

/**
 * Holds the staged cache, or a copy of the checkout's, for the gate building its tree at `dir`.
 * @param ws - The checkout.
 * @param dir - The folder.
 * @returns The cache turn.
 */
export function stagedCacheTurn(ws: Workspace, dir: string): CacheTurn {
  const held = holdCache(ws)
  // Until every file has its time, no time vouches for any record.
  let stamped: ReturnType<typeof stampContentTimes> = { given: new Map(), kept: new Map() }
  let dropped = false
  return {
    settle: (entries, placed) => {
      stamped = stampContentTimes(dir, held, entries, placed)
    },
    place: () => {
      placeCache(held, dir)
    },
    vouched: () => stamped.kept,
    dropCache: () => {
      dropped = true
    },
    end: () => {
      releaseCache(held)
      if (!dropped) publishStagedCache(ws, dir, stamped.given)
    },
  }
}
