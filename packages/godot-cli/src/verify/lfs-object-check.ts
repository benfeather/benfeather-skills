import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'

import { cleanEnv, ToolError } from '@benfeather-skills/engine-runtime'

/**
 * The blobs HEAD's tree records in a repository, none before its first commit. An LFS pointer among
 * them names an object the commit doesn't add, so its object needn't be hashed again.
 * @param root - The root folder.
 * @returns The blobs HEAD's tree records in a repository, none before its first commit.
 */
export function headBlobs(root: string): ReadonlySet<string> {
  const proc = Bun.spawnSync(['git', 'ls-tree', '-r', '-z', '--format=%(objectname)', 'HEAD'], {
    cwd: root,
    env: cleanEnv(),
    stdout: 'pipe',
    stderr: 'ignore',
  })
  return new Set(proc.exitCode === 0 ? proc.stdout.toString().split('\0').filter(Boolean) : [])
}

/**
 * The SHA-256 of a file's bytes, read in 1 MiB chunks.
 * @param file - The file.
 * @returns The SHA-256 of a file's bytes, read in 1 MiB chunks.
 */
function sha256(file: string): string {
  const hash = createHash('sha256')
  const chunk = Buffer.allocUnsafe(1 << 20)
  const fd = openSync(file, 'r')
  try {
    for (let read; (read = readSync(fd, chunk, 0, chunk.length, null)) > 0;)
      hash.update(chunk.subarray(0, read))
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

/**
 * Checks that an LFS object holds the bytes its OID names. Git LFS's smudge trusts its local store,
 * so a corrupt object would otherwise reach the tree, and the private index would call it clean.
 *
 * @param object - The object.
 * @param oid - The object ID.
 * @param path - The path.
 * @throws ToolError LFS_OBJECT_CORRUPT naming the path and the fix.
 */
export function assertLfsObject(object: string, oid: string, path: string): void {
  if (sha256(object) === oid) return
  throw new ToolError(
    'LFS_OBJECT_CORRUPT',
    `The gate could not build the staged tree it judges: the LFS object for ${path} (${oid.slice(0, 12)}) does not hold the bytes its OID names. Run \`git lfs fsck --objects\`, which moves corrupt objects aside, then stage the file again or run \`git lfs fetch\`, and commit again. The working tree was not touched.`,
    { path, oid },
  )
}
