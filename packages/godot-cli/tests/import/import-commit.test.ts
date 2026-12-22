// An import records each post-import script's hash as planned, and only once it wrote each of the
// script's sources valid output of its own: an edit made while the import runs, a source it leaves
// invalid, keeps its old output for or never reaches, keeps the script pending.
import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { importProject } from '../../src/engine/godot.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import {
  importContext as contextOf,
  postImportCheckout,
  postImportScript as script,
} from '../support/post-import-fixture.ts'
import { inIsolation, testLimitMs } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const onClose = (close: () => void) => {
  cleanup.push(close)
}
const checkout = () => postImportCheckout(onClose)
const importContext = (f: Readonly<ReturnType<typeof checkout>>) => contextOf(f, onClose)

/**
 * The fake engine behind a wrapper that runs a shell line as an import starts, in the checkout.
 * @param f - The fixture.
 * @param ctx - The operation's context.
 * @param line - The line.
 * @returns The fake engine behind a wrapper that runs a shell line as an import starts, in the
 *   checkout.
 */
function engineThat(f: Readonly<ReturnType<typeof checkout>>, ctx: Context, line: string): Context {
  const engine = join(f.ws.root, '.tmp/acting-godot')
  f.write(
    '.tmp/acting-godot',
    `#!/bin/sh\ncase "$*" in *--quit*) (cd '${f.ws.root}' && ${line}) ;; esac\nexec '${String(ctx.env['GODOT'])}' "$@"\n`,
  )
  chmodSync(engine, 0o755)
  return { ...ctx, env: { ...ctx.env, GODOT: engine } }
}

inIsolation(
  'an import records the script as planned, so an edit made while it runs stays pending',
  async () => {
    const f = checkout()
    const edit =
      "printf 'extends EditorScenePostImport\\n# edited while importing\\n' > legs_import.gd"
    await importProject(engineThat(f, importContext(f), edit))
    expect(readFileSync(join(f.ws.root, 'legs_import.gd'), 'utf8')).toContain('edited while')
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
  },
  testLimitMs,
)

inIsolation(
  'an import that leaves a source invalid keeps its script pending, and says so',
  async () => {
    const f = checkout()
    const fail = "echo 'valid=false' >> walk.fbx.import"
    expect(await importProject(engineThat(f, importContext(f), fail))).toMatchObject({
      pendingPostImportScripts: [script],
    })
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
  },
  testLimitMs,
)

const scriptReturning = (body: string) =>
  `@tool\nextends EditorScenePostImport\n\n\nfunc _post_import(scene: Node) -> Object:\n${body}`

inIsolation(
  'an import whose post-import script returns null keeps the script pending, though Godot marks the import valid',
  async () => {
    const f = checkout()
    f.write('legs_import.gd', scriptReturning('\tscene.free()\n\treturn null\n'))
    expect(await importProject(importContext(f))).toMatchObject({
      pendingPostImportScripts: [script],
    })
    expect(readFileSync(join(f.ws.root, 'walk.fbx.import'), 'utf8')).not.toContain('valid=false')
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
  },
  testLimitMs,
)

inIsolation(
  'an import whose post-import script throws fails, and keeps the script pending',
  async () => {
    const f = checkout()
    const throwing = '\tvar missing: Variant = null\n\treturn missing.call(&"nope")\n'
    f.write('legs_import.gd', scriptReturning(throwing))
    const error = await importProject(importContext(f)).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'IMPORT_FAILED' })
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
  },
  testLimitMs,
)

inIsolation(
  'an import that never reaches one source of a script keeps the script pending',
  async () => {
    const f = checkout()
    f.write('import_skips', 'art/idle.fbx\n')
    expect(await importProject(importContext(f))).toMatchObject({
      pendingPostImportScripts: [script],
    })
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
  },
  testLimitMs,
)

inIsolation(
  'a rewritten .md5 with no import destinations leaves the post-import script pending',
  async () => {
    const f = checkout()
    const omitOutput = "sed -i 's/^dest_files=.*/dest_files=[]/' walk.fbx.import"
    expect(await importProject(engineThat(f, importContext(f), omitOutput))).toMatchObject({
      pendingPostImportScripts: [script],
    })
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
  },
  testLimitMs,
)
