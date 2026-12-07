import { describe, expect, it } from 'vitest'

import { check, checkNames } from '../src/checks.ts'

// Each check's script under plain Python, where bpy isn't importable.
const plain = (script: string, ...args: readonly string[]) => {
  const run = Bun.spawnSync(['python3', script, ...args], { stdout: 'pipe', stderr: 'pipe' })
  return { code: run.exitCode, stderr: run.stderr.toString() }
}

describe('a check under plain Python', () => {
  it.each(checkNames())('%s still answers --help', (name) => {
    expect(plain(check(name).script, '--help').code).toBe(0)
  })

  it('fails at once with one line naming the blender-cli commands to use', () => {
    const { code, stderr } = plain(check('selftest').script)
    expect(code).toBe(1)
    expect(stderr.trim().split('\n')).toHaveLength(1)
    expect(stderr).toContain('blender-cli selftest')
    expect(stderr).toContain('blender-cli run')
  })
})
