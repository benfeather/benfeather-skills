import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { loadExtensions } from '../../src/core/extensions.ts'
import { defineProjectOperation } from '../../src/core/project-operation.ts'
import { stagedDefinitions } from '../../src/core/staged-definitions.ts'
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
