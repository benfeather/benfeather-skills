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
import { lfsPointerLimit, parseLfsPointer } from './lfs-pointer.ts'
import { stagedGit } from './staged-git.ts'

const fix =
  'Fix what git reports: for an LFS object the store lacks, run `git lfs fetch` (godot-dev setup pulls them), then commit again.'

/** Where a store keeps an LFS object. */
const objectPath = (store: string, oid: string): string =>
  join(store, 'objects', oid.slice(0, 2), oid.slice(2, 4), oid)

/** The tracked files the snapshot's attributes give to Git LFS. */
function lfsFiles(target: string, entries: readonly IndexEntry[]): readonly string[] {
  const files = entries.filter(({ mode }) => mode === '100644' || mode === '100755')
  if (files.length === 0) return []
  const fields = stagedGit(target, ['check-attr', '-z', '--stdin', 'filter'], fix, {
    input: files.map(({ path }) => `${path}\0`).join(''),
    raw: true,
  }).split('\0')
  const paths: string[] = []
  for (let at = 0; at + 2 < fields.length; at += 3)
    if (fields[at + 2] === 'lfs') paths.push(fields[at] ?? '')
  return paths
}

/** Replaces a checked-out pointer with its object's content, sharing its blocks where it can. */
function place(file: string, object: string): void {
  const { mode } = lstatSync(file)
  unlinkSync(file)
  // A filesystem without reflinks falls back to a full copy.
  copyFileSync(object, file, constants.COPYFILE_FICLONE)
  chmodSync(file, mode & 0o7777)
}

/** Copies the objects of pointers git-lfs will smudge into the private store, where it reads them. */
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
 * extensions, text that may not be a pointer) goes through git-lfs's own smudge instead.
 *
 * @returns The paths given their objects' bytes by reflink.
 * @throws ToolError GIT_FAILED naming git's words and `git lfs fetch` when an object is missing.
 */
export function placeLfs(
  target: string,
  store: string,
  entries: readonly IndexEntry[],
): ReadonlySet<string> {
  const placed = new Set<string>()
  const smudged: string[] = []
  const texts: string[] = []
  for (const path of lfsFiles(target, entries)) {
    const file = join(target, path)
    // Git LFS reads nothing larger as a pointer, so the checkout already wrote its content.
    if (lstatSync(file).size > lfsPointerLimit) continue
    const text = readFileSync(file, 'utf8')
    const pointer = parseLfsPointer(text)
    const object = pointer?.extended === false ? objectPath(store, pointer.oid) : undefined
    if (
      object !== undefined &&
      lstatSync(object, { throwIfNoEntry: false })?.size === pointer?.size
    ) {
      place(file, object)
      placed.add(path)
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
