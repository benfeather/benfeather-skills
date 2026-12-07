import { describe, expect, it } from 'vitest'

import type { Harness } from '../src/harness.ts'
import { claude } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'

describe.each<Harness>([claude, codex])('$name.command', (harness) => {
  const request = { prompt: '-leading dash prompt', model: 'model-x', effort: 'high' } as const
  const command = harness.command(request)

  it('runs the requested model at the requested effort', () => {
    expect(command).toContain('model-x')
    expect(command.some((arg) => arg.includes('high'))).toBe(true)
  })

  it('passes the prompt as the last argument, after the options end', () => {
    expect(command.at(-1)).toBe(request.prompt)
    expect(command.at(-2)).toBe('--')
  })

  it('maps every tier to a model', () => {
    expect(new Set(Object.values(harness.models)).size).toBe(Object.keys(harness.models).length)
  })
})
