import { present } from '../core/narrow.ts'

/** Git LFS never reads a blob larger than this as a pointer, so such a file is its own content. */
export const lfsPointerLimit = 1024

/** The object a pointer names, and whether extensions rework it on the way out. */
export type LfsPointer = Readonly<{ oid: string; size: number; extended: boolean }>

const version = 'version https://git-lfs.github.com/spec/v1'
// After the version, a pointer's lines come sorted by key: extensions, then oid, then size.
const body =
  /^((?:ext-\d+-[a-z0-9]+ sha256:[0-9a-f]{64}\n)*)oid sha256:([0-9a-f]{64})\nsize (\d+)\n$/u

/**
 * The object a Git LFS pointer names, or undefined for text that isn't one.
 * @param text - The text.
 * @returns The object a Git LFS pointer names, or undefined for text that isn't one.
 */
export function parseLfsPointer(text: string): LfsPointer | undefined {
  if (!text.startsWith(`${version}\n`)) return undefined
  const match = body.exec(text.slice(version.length + 1))
  if (match === null) return undefined
  const [, extensions, oid, size] = match
  return {
    oid: present(oid, "a pointer's oid"),
    size: Number(present(size, "a pointer's size")),
    extended: present(extensions, "a pointer's extensions") !== '',
  }
}
