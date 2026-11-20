// A fake blender-dev for the assets run tests: it records each call's arguments and answers as
// `blender-dev --json run` does, so no Blender starts. FAKE_BLENDER_DEV_ERROR, a code, makes it fail;
// FAKE_BLENDER_DEV_CRASH makes it exit 2 without its result.
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

const script = `#!${process.execPath}
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(process.env.FAKE_BLENDER_DEV_CALLS, JSON.stringify(args) + '\\n')
if (process.env.FAKE_BLENDER_DEV_CRASH) { console.log('{ crashed'); process.exit(2) }
const code = process.env.FAKE_BLENDER_DEV_ERROR
const forward = args.slice(args.indexOf('--') + 1)
const result = code
  ? { ok: false, operation: 'run', data: null, error: { code, message: 'Blender exited 1.', details: { output: 'Traceback\\n' } } }
  : { ok: true, operation: 'run', data: { exitCode: 0, output: 'blended ' + forward.join(' ') + '\\n' }, error: null }
console.log(JSON.stringify(result))
process.exit(code ? 1 : 0)
`

/** A PATH holding only the tools a converter run needs, and blender-dev's fake when asked. */
export interface FakeBlenderDev {
  /** The environment to run under: PATH is the fake's bin folder alone. */
  readonly env: Readonly<Record<string, string>>
  /** The argument lists blender-dev was called with, oldest first. */
  readonly calls: () => readonly (readonly string[])[]
}

/** Makes the bin folder in `dir`, with git, bash and python3 linked in, and the fake if `present`. */
export function fakeBlenderDev(dir: string, present: boolean): FakeBlenderDev {
  const bin = join(dir, 'bin')
  const calls = join(dir, 'blender-dev-calls.jsonl')
  mkdirSync(bin, { recursive: true })
  writeFileSync(calls, '')
  for (const name of ['git', 'bash', 'python3']) {
    const found = Bun.which(name)
    if (found !== null) symlinkSync(found, join(bin, name))
  }
  if (present) {
    writeFileSync(join(bin, 'blender-dev'), script)
    chmodSync(join(bin, 'blender-dev'), 0o755)
  }
  return {
    env: { ...cleanPath(), PATH: bin, FAKE_BLENDER_DEV_CALLS: calls },
    calls: () =>
      readFileSync(calls, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => z.array(z.string()).parse(JSON.parse(line))),
  }
}

const cleanPath = (): Record<string, string> =>
  Object.fromEntries(
    Object.entries(process.env).flatMap(([key, value]) =>
      value === undefined || key === 'PATH' ? [] : [[key, value]],
    ),
  )
