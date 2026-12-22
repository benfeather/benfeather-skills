import { dirname } from 'node:path'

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

  it('one that prints no version fails BLENDER_TOO_OLD, its version unknown', () => {
    expect(() => findBlender({ BLENDER: fakeBlender('') })).toThrow(
      /of unknown version .* too old/u,
    )
  })

  it('an empty $BLENDER looks for blender on PATH', () => {
    const path = fakeBlender('6.0')
    expect(findBlender({ BLENDER: '', PATH: dirname(path) })).toEqual({ path, version: '6.0' })
  })

  it("with none on PATH, the macOS app's is found", () => {
    const path = fakeBlender()
    expect(findBlender({ PATH: '' }, path)).toEqual({ path, version: '5.1.1' })
  })

  it('none fails BLENDER_NOT_FOUND', () => {
    expect(() =>
      findBlender({ BLENDER: '/nonexistent/blender', PATH: '' }, '/nonexistent/app'),
    ).toThrow(/not found/u)
    expect(() => findBlender({}, '/nonexistent/app')).toThrow(/not found/u)
  })

  it('a run is headless, factory, blendkit put on sys.path before its file and script', () => {
    const run = { script: '/s.py', args: ['--x'], blend: '/m.blend' }
    const command = blenderCommand('/b', run)
    expect(command.slice(0, 3)).toEqual(['/b', '-b', '--factory-startup'])
    expect(command.slice(-5)).toEqual(['/m.blend', '--python', '/s.py', '--', '--x'])
    const prelude = command[command.indexOf('--python-expr') + 1]
    expect(prelude).toContain(`sys.path.insert(0, ${JSON.stringify(pythonDir)})`)
    // The file a run opens may be one its Blender can't read: the version is asked first.
    expect(prelude).toContain('bpy.app.version')
    expect(blenderCommand('/b', { ...run, blend: undefined })).not.toContain('/m.blend')
  })
})
