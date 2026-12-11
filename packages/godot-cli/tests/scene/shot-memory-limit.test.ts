import { ToolError } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { shotMemoryLimit } from '../../src/scene/shot-memory-limit.ts'
import { instance } from '../support/shapes.ts'

const limit = new ToolError('MEMORY_LIMIT', 'Stopped the run: godot held 8.1 GB resident.', {
  rssGB: 8.1,
})

describe('a scene shot past its memory limit', () => {
  it('names the software renderer as the likely cause and suggests the GPU', () => {
    const error = shotMemoryLimit(limit, 'software')
    expect(error).toMatchObject({
      code: 'MEMORY_LIMIT',
      message: expect.stringMatching(/Stopped the run.*llvmpipe.*--render gpu/su) as unknown,
      details: { rssGB: 8.1, render: 'software' },
    })
  })

  it("points a GPU shot at the scene's own build, not at the GPU", () => {
    const { message } = instance(ToolError, shotMemoryLimit(limit, 'gpu'))
    expect(message).toContain('Stopped the run')
    expect(message).not.toContain('--render gpu')
    expect(message).toMatch(/headless/u)
  })

  it('keeps any other error as it was', () => {
    const other = new ToolError('SCENE_SHOT_FAILED', 'no camera')
    expect(shotMemoryLimit(other, 'software')).toBe(other)
  })
})
