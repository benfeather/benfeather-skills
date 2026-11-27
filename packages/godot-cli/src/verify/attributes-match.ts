import { basename, join } from 'node:path'

import { checkoutReadEnv } from './checkout-read-env.ts'
import type { IndexEntry } from './index-entries.ts'
import { sameBytes } from './same-bytes.ts'
import { stagedGit } from './staged-git.ts'

const fix = 'Check the checkout’s .gitattributes files with git status, then commit again.'

/** The facts compared: the checkout, the hook's index and the snapshot written from it. */
export type AttributesMatch = Readonly<{
  /** The checkout, read only. */
  source: string
  /** The hook's index, else the checkout's own. */
  index?: string | undefined
  /** The snapshot repository. */
  target: string
  /** The snapshot's index entries. */
  entries: readonly IndexEntry[]
}>

/**
 * Whether every .gitattributes file of the checkout's working tree holds what the snapshot's does:
 * each one the index tracks has the same bytes, and the checkout has no other, ignored or not.
 */
export function attributesMatch({ source, index, target, entries }: AttributesMatch): boolean {
  const tracked = entries.filter(({ path }) => basename(path) === '.gitattributes')
  if (!tracked.every(({ path }) => sameBytes(join(source, path), join(target, path)))) return false
  const others = stagedGit(
    source,
    ['ls-files', '-z', '--others', '--', ':(top,glob)**/.gitattributes'],
    fix,
    { env: checkoutReadEnv(index), raw: true },
  )
  return others === ''
}
