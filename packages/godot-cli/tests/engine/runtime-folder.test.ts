// A private Wayland display's runtime folder is removed without reaching through a mount, so a
// document portal's mount of the user's files at doc/ never loses them (#435).
import { mkdirSync, mkdtempSync, existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { mountsUnder, removeRuntimeFolder } from '../../src/engine/runtime-folder.ts'
import { inNamespace, packageRoot, withGnuRm } from '../support/fixtures.ts'

/**
 * A mountinfo line for a mount at `point`, its path escaped as the kernel writes it.
 * @param id - The ID.
 * @param point - The point.
 * @returns A mountinfo line for a mount at `point`, its path escaped as the kernel writes it.
 */
const mount = (id: number, point: string) =>
  `${id} 1 0:${id} / ${point.replaceAll(' ', '\\040')} rw,nosuid - fuse.portal portal rw`

it('finds every mount under a runtime folder, each before the one holding it', () => {
  const table = [
    mount(1, '/'),
    mount(2, '/tmp/run'),
    mount(3, '/tmp/run/doc/by-app'),
    mount(4, '/tmp/run/doc'),
    mount(5, '/tmp/run-other'),
    mount(6, '/tmp/run/a share'),
  ].join('\n')
  const found = mountsUnder('/tmp/run', table)
  expect(found.toSorted()).toEqual(['/tmp/run/a share', '/tmp/run/doc', '/tmp/run/doc/by-app'])
  expect(found.indexOf('/tmp/run/doc/by-app')).toBeLessThan(found.indexOf('/tmp/run/doc'))
})

withGnuRm('removes a runtime folder with what the compositor left in it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'runtime-'))
  mkdirSync(join(folder, 'nested'))
  writeFileSync(join(folder, 'nested/wayland-1.lock'), '')
  removeRuntimeFolder(folder, '')
  expect(existsSync(folder)).toBe(false)
})

// A mount namespace of its own lets the test mount a folder as the portal would, unprivileged; a
// process holding it open keeps it busy, so it stands for a mount that would not come off.
inNamespace('never deletes through a mount that stays: its files are kept', () => {
  const module = join(packageRoot, 'src/engine/runtime-folder.ts')
  const script = [
    'set -e',
    'd=$(mktemp -d)',
    'mkdir "$d/doc"',
    'mount -t tmpfs portal "$d/doc"',
    'echo mine > "$d/doc/user-file"',
    'touch "$d/wayland-1"',
    '(cd "$d/doc" && exec sleep 30) & holder=$!',
    `D="$d" "$0" -e "import { removeRuntimeFolder } from '${module}'; removeRuntimeFolder(process.env.D)"`,
    '[ -e "$d/doc/user-file" ] && echo kept',
    '[ -e "$d/wayland-1" ] || echo removed',
    'kill $holder; wait $holder || true',
    'umount "$d/doc"; rm -r "$d"',
  ].join('\n')
  const result = Bun.spawnSync(['unshare', '-rm', 'sh', '-c', script, process.execPath])
  expect(result.stdout.toString()).toBe('kept\nremoved\n')
})

withGnuRm(
  'a mount under the folder with no fusermount to take it off is skipped, and the rest removed',
  () => {
    const folder = mkdtempSync(join(tmpdir(), 'runtime-'))
    const bin = mkdtempSync(join(tmpdir(), 'rm-only-'))
    symlinkSync(String(Bun.which('rm')), join(bin, 'rm'))
    vi.stubEnv('PATH', bin)
    try {
      removeRuntimeFolder(folder, mount(40, join(folder, 'doc')))
    } finally {
      vi.unstubAllEnvs()
      rmSync(bin, { recursive: true, force: true })
    }
    expect(existsSync(folder)).toBe(false)
  },
)
