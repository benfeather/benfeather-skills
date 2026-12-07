import { join } from 'node:path'

import { expect, it } from 'vitest'

import { pythonDir } from '../src/blender.ts'
import { runRequest } from '../src/execute.ts'
import { scratch } from './fake.ts'

it("a run's script is blender-cli's own when the caller's folder has none of that name", () => {
  const request = runRequest({ kind: 'run', script: 'sheet.py', args: [], gpu: false }, scratch())
  expect(request.script).toBe(join(pythonDir, 'sheet.py'))
})

it("a run's --blend file is found from the caller's folder", () => {
  const cwd = scratch()
  const command = {
    kind: 'run',
    script: 'make.py',
    args: [],
    gpu: false,
    blend: 'a.blend',
  } as const
  expect(runRequest(command, cwd).blend).toBe(join(cwd, 'a.blend'))
})
