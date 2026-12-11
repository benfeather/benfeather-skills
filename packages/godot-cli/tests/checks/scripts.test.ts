import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { defined, inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const fixture = useFixtures()
afterEach(() => vi.unstubAllEnvs())

it('reports lint failures with the file and line reported by the linter', async () => {
  const f = fixture({ 'a.gd': 'extends Node\n' })
  const report = 'a.gd:1: Error: line too long (max-line-length)'
  const lint = ['sh', '-c', `printf '%s\\n' '${report}'; exit 1`, 'lint']
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', format: { gdscript: ['true'], lint } }),
  )
  const result = await execute('check scripts', { files: ['a.gd'] }, f.ws.root)
  expect(result.error).toMatchObject({
    code: 'PROCESS_FAILED',
    details: { output: `${report}\n` },
  })
})

it('--since checks the scripts changed since the ref, committed or not, new or ignored by Godot', async () => {
  const f = fixture({
    'game/kept.gd': 'class_name Kept\nextends Node\n',
    'game/user.gd': 'extends Node\nvar kept: Kept\n',
    'game/committed.gd': '',
    'game/edited.gd': '',
    'docs/.gdignore': '',
    'docs/sketch.gd': '',
  })
  // A lint that fails listing the files it was given, so the error shows which were checked.
  const lint = ['sh', '-c', 'printf "%s\\n" "$@"; exit 1', 'lint']
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', format: { gdscript: ['true'], lint } }),
  )
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Profile'])
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('game/committed.gd', 'extends Node\n')
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Edit committed.gd'])
  f.write('game/edited.gd', 'extends Node\n')
  f.write('game/new.gd', 'extends Node\n')
  // A script Godot ignores is still one a full check formats and lints.
  f.write('docs/sketch.gd', 'extends Node\n')
  const checked = async (input: Readonly<Record<string, unknown>>) => {
    const result = await execute('check scripts', input, f.ws.root)
    const { output } = z.looseObject({ output: z.string() }).parse(defined(result.error).details)
    return output.split('\n').filter(Boolean).toSorted()
  }
  expect(await checked({ since: base })).toEqual([
    'docs/sketch.gd',
    'game/committed.gd',
    'game/edited.gd',
    'game/new.gd',
  ])
  // A deleted script may leave others naming its class: those that loaded it are checked.
  git(f.ws.root, ['rm', '-q', 'game/kept.gd'])
  expect(await checked({ changed: true })).toEqual([
    'docs/sketch.gd',
    'game/edited.gd',
    'game/new.gd',
    'game/user.gd',
  ])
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

const vectorItems = ['begin * fog_depth_scale', 'end * fog_depth_scale', 'curve * fog_curve_scale']
const joinedItem = `\t\tVector3(${vectorItems.join(', ')}),`
const listFile = (item: string) => `extends RefCounted


func fog_shape(begin: float, end: float, curve: float) -> Array[Vector3]:
\treturn [
\t\tVector3.ZERO,
${item}
\t]
`
const joinedList = listFile(joinedItem)
const splitList = listFile(`\t\tVector3(
${vectorItems.map((item) => `\t\t\t${item},`).join('\n')}
\t\t),`)

// A formatted layout of a file: `measured` is the width gdscript-formatter 0.27 gives its joined
// line, which leaves out a list item's trailing comma and _init's return suffix.
type Layout = Readonly<{ joined: string; split: string; measured: number }>

function columns(line: string): number {
  return line.replaceAll('\t', '    ').length
}

const layouts: readonly Layout[] = [
  {
    joined: joinedConstructor,
    split: splitConstructor,
    measured: oneLine.length - ' -> void:'.length,
  },
  { joined: fittingFile, split: narrowedFile, measured: fittingFunction.length },
  { joined: joinedList, split: splitList, measured: columns(joinedItem) - ','.length },
]

// Use the packaged tools when present. The stand-ins model the formatter's width misses on runners
// that lack those commands, so the toolset's test gate still exercises the contract: a file in one
// of the layouts is joined when its measure fits the width, else split.
function formatCommands(root: string) {
  const formatter = Bun.which('gdscript-formatter')
  const linter = Bun.which('gdlint')
  if (formatter !== null && linter !== null) return { gdscript: [formatter], lint: [linter] }

  const table = layouts.map(({ joined, split, measured }, index) => {
    const files = [`layout_${index}_joined`, `layout_${index}_split`].map((name) =>
      join(root, name),
    )
    writeFileSync(files[0] ?? '', joined)
    writeFileSync(files[1] ?? '', split)
    return `${measured} ${files.join(' ')}\n`
  })
  writeFileSync(join(root, 'layouts'), table.join(''))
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
    '  while read -r measured joined split; do',
    '    if cmp -s "$joined" "$file" || cmp -s "$split" "$file"; then',
    '      if [ "$measured" -le "$width" ]; then expected="$joined"; else expected="$split"; fi',
    '    fi',
    `  done < '${join(root, 'layouts')}'`,
    '  if "$stdout"; then cat "$expected"; elif "$check"; then cmp -s "$expected" "$file" || exit 1;',
    '  elif [ "$expected" != "$file" ]; then cp "$expected" "$file"; fi',
    'done',
    '',
  ].join('\n')
  writeFileSync(gdscript, script, { mode: 0o755 })
  const lintScript = [
    '#!/bin/sh',
    'awk \'NR == FNR { if ($1 == "max-line-length:") limit = $2; if ($1 == "tab-characters:") tab = $2; next }',
    '  { line = $0; spaces = ""; for (i = 0; i < (tab == "" ? 1 : tab); i++) spaces = spaces " "',
    '    gsub(/\t/, spaces, line); if (length(line) > limit) bad = 1 }',
    '  END { exit bad }\' gdlintrc "$@"',
    '',
  ].join('\n')
  writeFileSync(lint, lintScript, { mode: 0o755 })
  return { gdscript: [gdscript], lint: [lint] }
}

async function checkScripts(source: string, gdlintrc: string): Promise<string> {
  const f = fixture({
    'a.gd': source,
    gdlintrc: gdlintrc,
    'project.godot': '[application]\n',
    'fresh_cache.cfg': '',
  })
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', format: formatCommands(f.ws.root) }),
  )
  vi.stubEnv('GODOT', fakeEngine(f.ws.root))
  const result = await execute('check scripts', { files: ['a.gd'] }, f.ws.root)
  expect(result.error).toBeNull()
  const check = await execute('format', { files: ['a.gd'], check: true }, f.ws.root)
  expect(check.error).toBeNull()
  return readFileSync(join(f.ws.root, 'a.gd'), 'utf8')
}

inNamespace.each([
  { limit: 101, expected: splitConstructor },
  { limit: oneLine.length - 1, expected: splitConstructor },
  { limit: oneLine.length, expected: joinedConstructor },
])(
  'keeps a constructor signature and its return type within a lint limit of $limit columns',
  async ({ limit, expected }) => {
    expect(await checkScripts(splitConstructor, `max-line-length: ${limit}\n`)).toBe(expected)
  },
)

inNamespace.each([
  { limit: columns(joinedItem) - 1, expected: splitList },
  { limit: columns(joinedItem), expected: joinedList },
])(
  'joins a list item, trailing comma included, only within a lint limit of $limit columns',
  async ({ limit, expected }) => {
    const gdlintrc = `max-line-length: ${limit}\ntab-characters: 4\n`
    expect(await checkScripts(splitList, gdlintrc)).toBe(expected)
    expect(await checkScripts(expected, gdlintrc)).toBe(expected)
  },
)

it('leaves a fitting constructor file with near-limit lines byte-for-byte unchanged', async () => {
  const f = fixture({
    'a.gd': fittingFile,
    'b.gd': joinedConstructor,
    gdlintrc: 'max-line-length: 100\n',
  })
  f.write(
    'godot-cli.json',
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
