import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { loadExtensions } from '../../src/core/extensions.ts'
import { defineProjectOperation } from '../../src/core/project-operation.ts'
import { operations } from '../../src/core/operations.ts'
import { stagedDefinitions } from '../../src/core/staged-definitions.ts'
import { stagedExtensionScope } from '../../src/core/staged-extension-scope.ts'
import { withStagedExtensions } from '../../src/core/with-staged-extensions.ts'
import { entryPointPath } from '../../src/entry-point.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it("a staged load's godot-cli shim names its modules by path, and binds in a process without its registry", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write('extension.ts', "import { define } from 'godot-cli'\nvoid define\n")
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  await loadExtensions(f.ws, { staged: true })
  const shim = readFileSync(join(f.ws.root, 'node_modules/godot-cli/index.ts'), 'utf8')
  const specifiers = [...shim.matchAll(/from "([^"]+)"/gu)].map((match) => match[1])
  expect(specifiers).toEqual([
    entryPointPath('extension'),
    entryPointPath('core/staged-definitions'),
  ])
  const unbound = stagedDefinitions(join(f.ws.root, 'no-registry'))
  expect(unbound.define).toBe(defineProjectOperation)
})

it("a staged gate's extension defines its operations in the gate's own registry, not the process's", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'extension.ts',
    "import { define, z } from 'godot-cli'\ndefine({ name: 'fixture staged', description: 'A staged fixture.', schema: z.object({}), handler: () => 'ok' })\n",
  )
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  const seen = await withStagedExtensions(f.ws, () =>
    Promise.resolve(stagedExtensionScope.getStore()?.operations.has('fixture staged')),
  )
  expect(seen).toBe(true)
  expect(operations.has('fixture staged')).toBe(false)
})
