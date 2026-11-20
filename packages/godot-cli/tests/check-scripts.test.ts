import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import '../src/operations/check-scripts.ts'
import { execute } from '../src/core/operations.ts'
import { fakeEngine } from './fake-engine.ts'
import { isolation, useFixtures } from './fixtures.ts'

const fixture = useFixtures()
afterEach(() => vi.unstubAllEnvs())

it('reports lint failures with the file and line reported by the linter', async () => {
  const f = fixture({ 'a.gd': 'extends Node\n' })
  const report = 'a.gd:1: Error: line too long (max-line-length)'
  const lint = ['sh', '-c', `printf '%s\\n' '${report}'; exit 1`, 'lint']
  f.write(
    'godot-dev.json',
    JSON.stringify({ version: 1, devShell: 'none', format: { gdscript: ['true'], lint } }),
  )
  const result = await execute('check scripts', { files: ['a.gd'] }, f.ws.root)
  expect(result.error).toMatchObject({
    code: 'PROCESS_FAILED',
    details: { output: `${report}\n` },
  })
})

const parameters = [
  '_first_checkpoint: Vector2',
  '_second_checkpoint: Vector2',
  '_route_label_name: StringName',
]
const oneLine = `func _init(${parameters.join(', ')}) -> void:`
const splitConstructor = `extends RefCounted


func _init(
${parameters.map((parameter) => `\t${parameter},`).join('\n')}
) -> void:
	pass
`
const joinedConstructor = `extends RefCounted


${oneLine}
	pass
`

// Use the packaged tools when present. The stand-ins model the constructor width bug on
// runners that lack those commands, so the toolset's test gate still exercises the contract.
function formatCommands(root: string) {
  const formatter = Bun.which('gdscript-formatter')
  const linter = Bun.which('gdlint')
  if (formatter !== null && linter !== null) return { gdscript: [formatter], lint: [linter] }

  const gdscript = join(root, 'gdscript-formatter')
  const lint = join(root, 'gdlint')
  const script = [
    '#!/bin/sh',
    'width=100',
    'check=false',
    'while [ "$#" -gt 1 ]; do',
    '  case "$1" in',
    '    --max-line-length) width="$2"; shift ;;',
    '    --check) check=true ;;',
    '  esac',
    '  shift',
    'done',
    `if [ "$width" -ge ${oneLine.length - ' -> void:'.length} ] && grep -q "^func _init($" "$1"; then`,
    '  if "$check"; then exit 1; fi',
    '  cp joined.txt "$1"',
    'fi',
    '',
  ].join('\n')
  writeFileSync(gdscript, script, { mode: 0o755 })
  writeFileSync(
    lint,
    '#!/bin/sh\nawk \'NR == FNR { limit = $2; next } length($0) > limit { exit 1 }\' gdlintrc "$1"\n',
    { mode: 0o755 },
  )
  return { gdscript: [gdscript], lint: [lint] }
}

it.skipIf(!isolation).each([
  { limit: 101, expected: splitConstructor },
  { limit: oneLine.length, expected: joinedConstructor },
])(
  'keeps a constructor within the configured lint limit of $limit columns',
  async ({ limit, expected }) => {
    const f = fixture({
      'a.gd': splitConstructor,
      'gdlintrc': `max-line-length: ${limit}\n`,
      'joined.txt': joinedConstructor,
      'project.godot': '[application]\n',
      'fresh_cache.cfg': '',
    })
    f.write(
      'godot-dev.json',
      JSON.stringify({ version: 1, devShell: 'none', format: formatCommands(f.ws.root) }),
    )
    vi.stubEnv('GODOT', fakeEngine(f.ws.root))
    const result = await execute('check scripts', { files: ['a.gd'] }, f.ws.root)
    expect(result.error).toBeNull()
    expect(readFileSync(join(f.ws.root, 'a.gd'), 'utf8')).toBe(expected)
    const check = await execute('format', { files: ['a.gd'], check: true }, f.ws.root)
    expect(check.error).toBeNull()
  },
)
