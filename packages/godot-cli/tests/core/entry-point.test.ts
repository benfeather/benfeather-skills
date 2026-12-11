// Where godot-cli finds its own package and the files it runs from.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { entryPointPath, packageFolder, toolRoot } from '../../src/entry-point.ts'

it('the package is the nearest folder holding a package.json, and its entry points lie in its code', () => {
  expect(packageFolder(join(toolRoot, 'src/workers'))).toBe(toolRoot)
  expect(existsSync(entryPointPath('workers/job'))).toBe(true)
  expect(() => packageFolder('/')).toThrow('No package.json holds /.')
})
