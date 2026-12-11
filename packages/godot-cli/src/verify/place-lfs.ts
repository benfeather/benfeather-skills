import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import type { IndexEntry } from './index-entries.ts'
import { assertLfsObject, headBlobs } from './lfs-object-check.ts'
import { type LfsPointer, lfsPointerLimit, parseLfsPointer } from './lfs-pointer.ts'
import { stagedGit } from './staged-git.ts'

const fix =
  'Fix what git reports: for an LFS object the store lacks, run `git lfs fetch` (godot-cli setup pulls them), then commit again.'

/**
 * Where a store keeps an LFS object.
 * @param store - The store.
 * @param oid - The object ID.
 * @returns Where a store keeps an LFS object.
 */
const objectPath = (store: string, oid: string): string =>
  join(store, 'objects', oid.slice(0, 2), oid.slice(2, 4), oid)

/**
 * The tracked files the snapshot's attributes give to Git LFS.
 * @param target - The target.
 * @param entries - The entries.
 * @returns The tracked files the snapshot's attributes give to Git LFS.
 */
function lfsFiles(target: string, entries: readonly IndexEntry[]): readonly IndexEntry[] {
  const files = entries.filter(({ mode }) => mode === '100644' || mode === '100755')
  if (files.length === 0) return []
  const fields = stagedGit(target, ['check-attr', '-z', '--stdin', 'filter'], fix, {
    input: files.map(({ path }) => `${path}\0`).join(''),
    raw: true,
  }).split('\0')
  // check-attr answers in its input's order, one path, attribute and value apiece.
  return files.filter((_, at) => fields[at * 3 + 2] === 'lfs')
}

/**
 * Replaces a checked-out pointer with its object's content, sharing its blocks where it can.
 * @param file - The file.
 * @param object - The object.
 */
function place(file: string, object: string): void {
  const { mode } = lstatSync(file)
  unlinkSync(file)
  // A filesystem without reflinks falls back to a full copy.
  copyFileSync(object, file, constants.COPYFILE_FICLONE)
  chmodSync(file, mode & 0o7777)
}

/**
 * A pointer's object in the store when it has the pointer's size, hashed first when the commit adds
 * it; undefined when the store lacks it or its size differs.
 * @param store - The store.
 * @param pointer - The pointer.
 * @param path - The path.
 * @param added - Whether added.
 * @returns A pointer's object in the store when it has the pointer's size, hashed first when the
 *   commit adds it.
 */
function storedObject(
  store: string,
  pointer: LfsPointer,
  path: string,
  added: boolean,
): string | undefined {
  const object = objectPath(store, pointer.oid)
  const stat = lstatSync(object, { throwIfNoEntry: false })
  if (stat === undefined) return undefined
  if (added) assertLfsObject(object, pointer.oid, path)
  return stat.size === pointer.size ? object : undefined
}

/**
 * Copies the objects of pointers git-lfs will smudge into the private store, where it reads them.
 * @param target - The target.
 * @param store - The store.
 * @param texts - The texts.
 */
function seedPrivate(target: string, store: string, texts: readonly string[]): void {
  for (const text of texts) {
    const pointer = parseLfsPointer(text)
    if (pointer === undefined) continue
    const from = objectPath(store, pointer.oid)
    if (lstatSync(from, { throwIfNoEntry: false }) === undefined) continue
    const to = objectPath(join(target, '.git/lfs'), pointer.oid)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to, constants.COPYFILE_FICLONE)
  }
}

/**
 * Puts each LFS file's content in a tree checked out with its pointers, by reflinking its object
 * from the checkout's store. Any other small file Git LFS owns (a missing object, a pointer with
 * extensions, text that may not be a pointer) goes through git-lfs's own smudge instead. An object
 * the commit adds, whose pointer HEAD lacks, is hashed first, at the cost of reading only what the
 * commit adds; an object HEAD records was there before the commit.
 *
 * @param target - The target.
 * @param store - The store.
 * @param entries - The entries.
 * @returns The OID of each file placed from its object, by path.
 * @throws ToolError GIT_FAILED naming git's words and `git lfs fetch` when an object is missing,
 *   and LFS_OBJECT_CORRUPT when an added object's bytes don't match its OID.
 */
export function placeLfs(
  target: string,
  store: string,
  entries: readonly IndexEntry[],
): ReadonlyMap<string, string> {
  const placed = new Map<string, string>()
  const smudged: string[] = []
  const texts: string[] = []
  const files = lfsFiles(target, entries)
  const head = files.length === 0 ? new Set<string>() : headBlobs(target)
  for (const { path, object: blob } of files) {
    const file = join(target, path)
    // Git LFS reads nothing larger as a pointer, so the checkout already wrote its content.
    if (lstatSync(file).size > lfsPointerLimit) continue
    const text = readFileSync(file, 'utf8')
    const pointer = parseLfsPointer(text)
    const object =
      pointer === undefined ? undefined : storedObject(store, pointer, path, !head.has(blob))
    if (pointer?.extended === false && object !== undefined) {
      place(file, object)
      placed.set(path, pointer.oid)
    } else {
      smudged.push(path)
      texts.push(text)
    }
  }
  if (smudged.length === 0) return placed
  seedPrivate(target, store, texts)
  // checkout-index skips a file its index already matches, however forced, so the pointers go first.
  for (const path of smudged) unlinkSync(join(target, path))
  stagedGit(target, ['checkout-index', '-f', '-u', '-z', '--stdin'], fix, {
    input: smudged.map((path) => `${path}\0`).join(''),
  })
  return placed
}
