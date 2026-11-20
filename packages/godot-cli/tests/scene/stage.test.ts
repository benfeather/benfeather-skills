import { describe, expect, it } from 'vitest'

import { rendererFact, requireStage } from '../../src/scene/stage.ts'
import { staged } from '../support/scene-staged.ts'

describe('scene stage', () => {
  it('passes a run whose runner wrote a result and Godot logged no error', () => {
    expect(() => {
      requireStage(staged({ ok: true }), 'SCENE_SHOT_FAILED', 'scene shot', false)
    }).not.toThrow()
  })

  it('fails a run that timed out, errored, exited non-zero or wrote no result, saying which', () => {
    const failures = [
      staged({ ok: true }, { timedOut: true }),
      staged({ error: 'no camera at Camera' }),
      staged({ ok: true }, { exitCode: 1 }),
      staged({}),
    ].map((run) => {
      try {
        requireStage(run, 'SCENE_SHOT_FAILED', 'scene shot', true)
      } catch (error) {
        return error
      }
      return null
    })
    for (const failure of failures)
      expect(failure).toMatchObject({ code: 'SCENE_SHOT_FAILED', message: /scene shot/u })
    expect(String(failures[1])).toContain('no camera at Camera')
    expect(new Set(failures.map(String)).size).toBe(failures.length)
  })

  it('fails on a logged engine error unless errors are allowed', () => {
    const logged = staged({ ok: true }, { output: 'SCRIPT ERROR: boom\n' })
    expect(() => {
      requireStage(logged, 'SCENE_SHOT_FAILED', 'scene shot', false)
    }).toThrow(
      expect.objectContaining({
        details: expect.objectContaining({ errors: ['SCRIPT ERROR: boom'] }) as unknown,
      }),
    )
    expect(() => {
      requireStage(logged, 'SCENE_SHOT_FAILED', 'scene shot', true)
    }).not.toThrow()
  })

  it('names the renderer the engine reported beside the one asked for', () => {
    const reported = rendererFact(
      staged({ renderer: { driver: 'vulkan', method: 'forward_plus', adapter: 'llvmpipe' } }),
    )
    for (const part of ['vulkan', 'forward_plus', 'llvmpipe', 'software'])
      expect(reported).toContain(part)
    const facts = [reported, rendererFact(staged({ renderer: {} })), rendererFact(staged({}))]
    for (const fact of facts) expect(fact).toContain('software')
    expect(new Set(facts).size).toBe(facts.length)
  })
})
