import { git } from '@benfeather-skills/engine-runtime'

import type { useFixtures } from './fixtures.ts'

/**
 * A fixture made by `make` whose `*.png` files Git LFS stores, with `files` staged through it.
 * @param make - The make.
 * @param files - The files.
 * @returns A fixture made by `make` whose `*.png` files Git LFS stores, with `files` staged through
 *   it.
 */
export function lfsFixture(
  make: ReturnType<typeof useFixtures>,
  files: Readonly<Record<string, string>>,
): ReturnType<ReturnType<typeof useFixtures>> {
  const f = make()
  for (const [key, value] of [
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
    ['filter.lfs.required', 'true'],
  ] as const)
    git(f.ws.root, ['config', key, value])
  f.write('.gitattributes', '*.png filter=lfs diff=lfs merge=lfs -text\n')
  for (const [path, text] of Object.entries(files)) f.write(path, text)
  git(f.ws.root, ['add', '.gitattributes', ...Object.keys(files)])
  return f
}
