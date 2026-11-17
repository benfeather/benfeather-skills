import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { Job } from '../src/core/jobs.ts'
import type { Context } from '../src/core/operations.ts'
import type { fixture as makeFixture } from './fixtures.ts'

/**
 * A fixture whose engine is a stand-in printing `version` (the GODOT a pass key reads), with a
 * context whose job keeps the passes it records.
 */
export function passCheckout(
  fixture: typeof makeFixture,
  version = '4.7.2.stable',
): {
  f: ReturnType<typeof makeFixture>
  ctx: Context
  env: NodeJS.ProcessEnv
  engine: string
  id: string
} {
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none' }) })
  const engine = join(f.ws.root, '.tmp/godot')
  f.write('.tmp/godot', `#!/bin/sh\necho ${version}\n`)
  chmodSync(engine, 0o755)
  const env = { ...process.env, GODOT: engine }
  const job = new Job(f.ws, 'verify', {})
  const ctx: Context = { ws: f.ws, env, signal: new AbortController().signal, job }
  return { f, ctx, env, engine, id: job.record.id }
}
