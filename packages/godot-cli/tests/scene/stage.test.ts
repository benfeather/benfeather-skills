import { describe, expect, it } from 'vitest'

import { rendererFact, requireStage } from '../../src/scene/stage.ts'
import { staged } from '../support/scene-staged.ts'

describe('scene stage', () => {
  it('passes a run whose runner wrote a result and Godot logged no error', () => {
    expect(() => {
      requireStage(staged({ ok: true }), 'SCENE_SHOT_FAILED', 'scene shot')
    }).not.toThrow()
  })

  it('fails a run that timed out, errored, exited non-zero or wrote no result, saying which', () => {
    const failures = [
      staged({ ok: true }, { timedOut: true }, true),
      staged({ error: 'no camera at Camera' }, {}, true),
      staged({ ok: true }, { exitCode: 1 }, true),
      staged({}, {}, true),
    ].map((run) => {
      try {
        requireStage(run, 'SCENE_SHOT_FAILED', 'scene shot')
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
    const output = { output: 'SCRIPT ERROR: boom\n' }
    expect(() => {
      requireStage(staged({ ok: true }, output), 'SCENE_SHOT_FAILED', 'scene shot')
    }).toThrow(
      expect.objectContaining({
        details: expect.objectContaining({ errors: ['SCRIPT ERROR: boom'] }) as unknown,
      }),
    )
    expect(() => {
      requireStage(staged({ ok: true }, output, true), 'SCENE_SHOT_FAILED', 'scene shot')
    }).not.toThrow()
  })

  it('names the error that stopped Godot over the result it never wrote', () => {
    const stopped = staged({}, { exitCode: 143, output: 'SCRIPT ERROR: boom\n' })
    expect(() => {
      requireStage(stopped, 'SCENE_SHOT_FAILED', 'scene shot')
    }).toThrow(/SCRIPT ERROR: boom/u)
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
