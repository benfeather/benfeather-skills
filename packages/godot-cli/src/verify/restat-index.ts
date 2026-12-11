import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { stagedGit } from './staged-git.ts'

const fix =
  'Check the repository and that there is room for a temporary checkout, then commit again.'
const word = 0xffff_ffffn
const second = 1_000_000_000n
// An entry's fixed fields (times, ids, mode, size) come before its object name.
const statBytes = 40
const extendedFlag = 0x4000
const longName = 0xfff
const regularFile = 0o100000

/**
 * Writes a file's stat data over an index entry's, as Git's own 32-bit fields.
 * @param index - Whether it reads the index git was given.
 * @param at - Where it is.
 * @param file - The file.
 */
function writeStat(index: Buffer, at: number, file: Buffer): void {
  const stat = lstatSync(file, { bigint: true })
  // Slot 6, the mode, stays the entry's own.
  for (const [slot, value] of [
    [0, stat.ctimeNs / second],
    [1, stat.ctimeNs % second],
    [2, stat.mtimeNs / second],
    [3, stat.mtimeNs % second],
    [4, stat.dev],
    [5, stat.ino],
    [7, stat.uid],
    [8, stat.gid],
    [9, stat.size],
  ] as const)
    index.writeUInt32BE(Number(value & word), at + slot * 4)
}

/**
 * Records in a private index (version 2 or 3, one file) the stat data its tree's files now have,
 * after their content was placed, so Git counts each unchanged without reading it, as if the
 * checkout had written them.
 *
 * @param target - The target.
 * @throws ToolError GIT_FAILED when the index has another layout.
 */
export function restatIndex(target: string): void {
  const path = join(target, '.git/index')
  const index = readFileSync(path)
  const version = index.readUInt32BE(4)
  if (index.toString('latin1', 0, 4) !== 'DIRC' || (version !== 2 && version !== 3))
    throw new ToolError(
      'GIT_FAILED',
      `The staged tree's index has a layout the gate can't read (version ${version}). ${fix}`,
    )
  const algorithm = stagedGit(target, ['rev-parse', '--show-object-format'], fix)
  const hashSize = algorithm === 'sha256' ? 32 : 20
  // Paths stay bytes, as Git wrote them.
  const root = Buffer.from(`${target}/`)
  let at = 12
  for (let entry = index.readUInt32BE(8); entry > 0; entry -= 1) {
    const flags = index.readUInt16BE(at + statBytes + hashSize)
    const name = at + statBytes + hashSize + 2 + ((flags & extendedFlag) === 0 ? 0 : 2)
    const length =
      (flags & longName) === longName ? index.indexOf(0, name) - name : flags & longName
    if ((index.readUInt32BE(at + 24) & 0o170000) === regularFile)
      writeStat(index, at, Buffer.concat([root, index.subarray(name, name + length)]))
    // Entries pad with NULs to a multiple of eight bytes.
    at += (name - at + length + 8) & ~7
  }
  const body = index.length - hashSize
  if (index.subarray(body).some((byte) => byte !== 0))
    createHash(algorithm).update(index.subarray(0, body)).digest().copy(index, body)
  writeFileSync(`${path}.restat`, index)
  renameSync(`${path}.restat`, path)
}
