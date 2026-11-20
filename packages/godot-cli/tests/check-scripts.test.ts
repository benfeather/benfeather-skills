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

const fittingFunction = `func route(${parameters.join(', ')}):`
const fittingFile = `extends RefCounted


func _init() -> void:
	pass


${fittingFunction}
	pass
`
const narrowedFile = fittingFile.replace(
  fittingFunction,
  `func route(
${parameters.map((parameter) => `	${parameter},`).join('\n')}
):`,
)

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
    'stdout=false',
    'while [ "$#" -gt 1 ]; do',
    '  case "$1" in',
    '    --max-line-length) width="$2"; shift ;;',
    '    --check) check=true ;;',
    '    --stdout) stdout=true ;;',
    '    *) break ;;',
    '  esac',
    '  shift',
    'done',
    'for file in "$@"; do',
    '  expected="$file"',
    `  if [ "$width" -ge ${oneLine.length - ' -> void:'.length} ] && grep -q "^func _init($" "$file"; then`,
    '    expected=joined.txt',
    `  elif [ "$width" -lt ${oneLine.length - ' -> void:'.length} ] && grep -q "^func _init([^)]" "$file"; then`,
    '    expected=split.txt',
    `  elif [ "$width" -lt ${fittingFunction.length} ] && grep -q "^func route(." "$file"; then`,
    '    expected=narrowed.txt',
    '  fi',
    '  if "$stdout"; then cat "$expected"; elif "$check"; then cmp -s "$expected" "$file" || exit 1;',
    '  elif [ "$expected" != "$file" ]; then cp "$expected" "$file"; fi',
    'done',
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

it('leaves a fitting constructor file with near-limit lines byte-for-byte unchanged', async () => {
  const f = fixture({
    'a.gd': fittingFile,
    'b.gd': joinedConstructor,
    'joined.txt': joinedConstructor,
    'gdlintrc': 'max-line-length: 100\n',
    'narrowed.txt': narrowedFile,
    'split.txt': splitConstructor,
  })
  f.write(
    'godot-dev.json',
    JSON.stringify({ version: 1, devShell: 'none', format: formatCommands(f.ws.root) }),
  )
  const check = { files: ['a.gd'], check: true }
  expect((await execute('format', check, f.ws.root)).error).toBeNull()
  const input = { files: ['a.gd', 'b.gd'] }
  expect((await execute('format', { ...input, check: true }, f.ws.root)).error?.code).toBe(
    'PROCESS_FAILED',
  )
  expect(readFileSync(join(f.ws.root, 'b.gd'), 'utf8')).toBe(joinedConstructor)
  expect((await execute('format', input, f.ws.root)).error).toBeNull()
  expect(readFileSync(join(f.ws.root, 'a.gd'), 'utf8')).toBe(fittingFile)
  expect(readFileSync(join(f.ws.root, 'b.gd'), 'utf8')).toBe(splitConstructor)
  expect((await execute('format', { ...input, check: true }, f.ws.root)).error).toBeNull()
})
