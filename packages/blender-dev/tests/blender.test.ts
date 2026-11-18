import { describe, expect, it } from 'vitest'

import { blenderCommand, findBlender, pythonDir } from '../src/blender.ts'
import { fakeBlender } from './fake.ts'

describe('Blender', () => {
  it('$BLENDER names it, and its version is read', () => {
    const path = fakeBlender()
    expect(findBlender({ BLENDER: path })).toEqual({ path, version: '5.1.1' })
  })

  it('one older than 5.1 fails BLENDER_TOO_OLD', () => {
    expect(() => findBlender({ BLENDER: fakeBlender('4.5.3') })).toThrow(/4\.5\.3 .* too old/u)
  })

  it('none fails BLENDER_NOT_FOUND', () => {
    expect(() => findBlender({ BLENDER: '/nonexistent/blender', PATH: '' })).toThrow(/not found/u)
  })

  it('a run is headless, factory, blendkit first on sys.path, its arguments after --', () => {
    const command = blenderCommand(
      { path: '/b', version: '5.1.1' },
      { script: '/s.py', args: ['--x'], blend: '/m.blend' },
    )
    expect(command).toEqual([
      '/b',
      '-b',
      '--factory-startup',
      '/m.blend',
      '--python-exit-code',
      '1',
      '--python-expr',
      `import sys; sys.path.insert(0, ${JSON.stringify(pythonDir)})`,
      '--python',
      '/s.py',
      '--',
      '--x',
    ])
  })
})
