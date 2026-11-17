// Explicit integration entry point; not part of the fast contract-test suite.
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import { packageRoot, toolRoot } from '../src/core/config.ts'
import type { Result } from '../src/core/operations.ts'
import { run, requireSuccess } from '../src/core/process.ts'

const root = mkdtempSync(join(tmpdir(), 'godot-dev-copied-'))
cpSync(toolRoot, join(root, 'tools'), {
  recursive: true,
  filter: (path) =>
    !path
      .split(sep)
      .some((part) => ['node_modules', '.bun', '.fallow', '__pycache__'].includes(part)),
})
for (const path of [
  'package.json',
  'bun.lock',
  'tsconfig.json',
  '.oxlintrc.json',
  '.oxfmtrc.json',
  '.fallowrc.json',
])
  cpSync(join(packageRoot, path), join(root, path))
writeFileSync(
  join(root, 'project.godot'),
  'config_version=5\n\n[application]\nconfig/name="Portable fixture"\nrun/main_scene="res://main.tscn"\n\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n',
)
writeFileSync(
  join(root, 'main.tscn'),
  '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n',
)
writeFileSync(join(root, 'main.gd'), 'extends Node\n\n\nfunc _ready() -> void:\n\tpass\n')
mkdirSync(join(root, 'tests'))
writeFileSync(join(root, 'tests/.gdignore'), '')
writeFileSync(
  join(root, 'tests/example_test.gd'),
  'extends SceneTree\n\n\nfunc _initialize() -> void:\n\tprint("Example tests: 1 checks, 0 failures")\n\tquit(0)\n',
)
const evidence = join(process.cwd(), '.tmp/portability')
mkdirSync(evidence, { recursive: true })
requireSuccess(
  await run(['bun', 'install', '--frozen-lockfile', '--ignore-scripts'], {
    cwd: root,
    log: join(evidence, 'packages.log'),
    timeoutMs: 120_000,
  }),
)
const results: Result[] = []
for (const operation of ['setup', 'verify']) {
  const log = join(evidence, `${operation}.json`)
  const child = await run([join(root, 'tools/dev'), '--project', root, operation, '--json'], {
    cwd: root,
    log,
    timeoutMs: 300_000,
    maxOutput: 1_000_000,
  })
  const result = JSON.parse(readFileSync(log, 'utf8')) as Result
  results.push(result)
  if (!result.ok || child.exitCode !== 0) {
    if (existsSync(join(root, '.tmp/godot-dev')))
      cpSync(join(root, '.tmp/godot-dev'), join(evidence, 'jobs'), { recursive: true })
    console.error(JSON.stringify({ root, result }))
    process.exit(1)
  }
}
for (const path of [
  'godot-dev.json',
  'nix',
  '.git',
  'tools/package.json',
  'tools/bun.lock',
  'tools/node_modules',
  'tools/.oxlintrc.json',
  'tools/.oxfmtrc.json',
  'tools/.fallowrc.json',
])
  if (existsSync(join(root, path)))
    throw new Error(`Portability fixture accidentally acquired ${path}`)
cpSync(join(root, '.tmp/godot-dev'), join(evidence, 'jobs'), { recursive: true })
console.log(
  JSON.stringify({
    ok: true,
    root,
    results: results.map((result) => ({
      operation: result.operation,
      jobId: result.jobId,
      ok: result.ok,
    })),
    evidence,
  }),
)
