// An import attempt that hangs is stopped, and the attempt after it keeps the imports it finished,
// unless it logged an error: one of them may then hold output its post-import script never made.
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect } from 'vitest'

import { attemptImport } from '../../src/import/attempt.ts'
import { inIsolation } from '../support/fixtures.ts'
import { importBase } from '../support/import-fixture.ts'
import { importContext, postImportCheckout } from '../support/post-import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const onClose = (close: () => void) => {
  cleanup.push(close)
}

const assets = ['walk.fbx', 'art/idle.fbx', 'rock.glb']
// Long enough for a stand-in engine to start on a busy machine.
const limits = { stallMs: 2000, totalMs: 60_000 }

/**
 * Imports three stale assets with a Godot whose first attempt finishes one, prints `logged`, and
 * hangs on the next, printing its line again as a multi-threaded import does.
 * @param logged - What the first attempt prints before it hangs.
 * @returns The attempt that passed, and the assets it reimported.
 */
async function afterHang(logged: string) {
  const f = postImportCheckout(onClose)
  const ctx = importContext(f, onClose)
  const { root } = f.ws
  const records = assets.map((source) => join(root, `${importBase(source)}.md5`))
  f.write(
    '.tmp/hanging-godot',
    `#!/bin/sh
case "$*" in *--version*) echo 4.7.2.stable; exit 0 ;; esac
reimport() { [ -e "$2" ] || { echo "[  10% ] reimport | $1"; echo "$1" >> '${root}/reimported'; echo done > "$2"; }; }
if [ ! -e '${root}/hung' ]; then
  touch '${root}/hung'
  reimport '${assets[0]}' '${records[0]}'
  printf '%s' '${logged}'
  rm '${root}/reimported'
  while :; do echo '[  40% ] reimport | ${assets[1]}'; sleep 0.1; done
fi
${assets.map((source, index) => `reimport '${source}' '${records[index]}'`).join('\n')}
`,
  )
  const godot = join(root, '.tmp/hanging-godot')
  chmodSync(godot, 0o755)
  const env = { ...ctx.env, GODOT: godot }
  const { attempts } = await attemptImport({ ...ctx, env }, root, assets, limits)
  expect(records.every((record) => existsSync(record))).toBe(true)
  const reimported = readFileSync(join(root, 'reimported'), 'utf8').trim().split('\n')
  const rechecked = readFileSync(join(root, '.godot/editor/filesystem_update4'), 'utf8')
  return { attempts, reimported, rechecked }
}

inIsolation(
  'an import that hangs is stopped, and its retry reimports only what it had not finished',
  async () => {
    const { attempts, reimported, rechecked } = await afterHang('')
    expect(attempts).toBe(2)
    expect(reimported).toEqual(assets.slice(1))
    // Godot must still check the finished one: it was stopped before it indexed any.
    expect(rechecked.split(`res://${assets[0]}\n`)).toHaveLength(3)
  },
  60_000,
)

inIsolation(
  'a retry reimports every stale asset after a stopped attempt that logged an error',
  async () => {
    const { attempts, reimported } = await afterHang('SCRIPT ERROR: Invalid call.\n')
    expect(attempts).toBe(2)
    expect(reimported).toEqual(assets)
  },
  60_000,
)
