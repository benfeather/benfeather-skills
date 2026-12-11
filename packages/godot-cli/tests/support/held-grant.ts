// What a stand-in engine's process holds, read from the admission its environment names
// (ENGINE_RUNTIME_ADMISSION) in the test's pools: `held-grant.ts gpu` (or slots, or memory) prints the
// holder token of its grant of that pool, empty for none; `held-grant.ts gpu slots` (or memory
// slots) prints the amount that grant's holder record holds, as `"slots": N`. Fake engines run it through heldGrant's shell words.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { gpuPool, memoryPool, poolsRoot, ownEnv } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

/**
 * The shell words that print what the process running them holds of `pool` (see the header).
 * @param pool - The pool.
 * @param amount - Whether amount.
 * @returns The shell words that print what the process running them holds of `pool`.
 */
export const heldGrant = (pool: 'gpu' | 'slots' | 'memory', amount = false): string =>
  `"$(${process.execPath} ${import.meta.filename} ${pool}${amount ? ' slots' : ''})"`

/**
 * The parsed JSON at `path`, or undefined when it is gone.
 * @param path - The path.
 * @returns The parsed JSON at `path`, or undefined when it is gone.
 */
function readJson(path: string): Record<string, unknown> | undefined {
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch {
    return undefined
  }
}

/**
 * The holder token of `pool`'s grant in the admission the environment names, if any.
 * @param pool - The pool.
 * @returns The holder token of `pool`'s grant in the admission the environment names, if any.
 */
function grantToken(pool: string): string | undefined {
  const token = ownEnv()['ENGINE_RUNTIME_ADMISSION'] ?? ''
  if (token === '') return undefined
  const record = readJson(join(poolsRoot(), 'admissions', `${token}.json`))
  const grant = record?.[pool]
  if (typeof grant === 'string') return grant
  const nested = z.looseObject({ token: z.unknown().optional() }).optional().parse(grant)?.token
  return typeof nested === 'string' ? nested : undefined
}

if (import.meta.main) {
  const [pool = '', field] = process.argv.slice(2)
  const token = grantToken(pool)
  if (token !== undefined && field === undefined) process.stdout.write(`${token}\n`)
  if (token !== undefined && field === 'slots' && pool !== 'slots') {
    const directory = pool === 'gpu' ? gpuPool().directory : memoryPool().directory
    const holder = readJson(join(directory, 'holders', `${token}.json`))
    process.stdout.write(`"slots": ${String(holder?.['slots'])}\n`)
  }
}
