import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'

import { Job } from '../../src/core/jobs.ts'
import type { Context } from '../../src/core/operations.ts'
import type { fixture as makeFixture } from './fixtures.ts'

/** A fixture's checkout with a stand-in engine, and a context whose job keeps what it records. */
export type StandIn = {
  readonly ctx: Context
  readonly env: NodeJS.ProcessEnv
  readonly engine: string
  readonly id: string
}

/**
 * Puts a stand-in engine running `script` at `.tmp/godot` in `f`, with the env and job to run it.
 * @param f - The fixture.
 * @param script - The script.
 * @returns The stand in.
 */
export function standInEngine(
  f: Readonly<ReturnType<typeof makeFixture>>,
  script: string,
): StandIn {
  const engine = join(f.ws.root, '.tmp/godot')
  f.write('.tmp/godot', `#!/bin/sh\n${script}\n`)
  chmodSync(engine, 0o755)
  const env = { ...ownEnv(), GODOT: engine }
  const job = new Job(f.ws, 'verify', {})
  const ctx: Context = { ws: f.ws, env, signal: new AbortController().signal, job }
  return { ctx, env, engine, id: job.record.id }
}

/**
 * A fixture whose engine is a stand-in printing `version` (the GODOT a pass key reads), with a
 * context whose job keeps the passes it records.
 * @param fixture - The fixture.
 * @param version - The version.
 * @returns A fixture whose engine is a stand-in printing `version`.
 */
export function passCheckout(
  fixture: typeof makeFixture,
  version = '4.7.2.stable',
): StandIn & { readonly f: ReturnType<typeof makeFixture> } {
  const f = fixture({ 'godot-cli.json': JSON.stringify({ version: 1, devShell: 'none' }) })
  return { f, ...standInEngine(f, `echo ${version}`) }
}
