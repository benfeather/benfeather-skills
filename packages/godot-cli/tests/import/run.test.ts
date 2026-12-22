// An import attempt fails on its exit, its timeout or an engine error it logged (#82), and a
// failed import names which; a pack model's missing textures warn rather than fail it.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { importProject } from '../../src/engine/godot.ts'
import { fixture, inIsolation, testLimitMs } from '../support/fixtures.ts'
import { instance } from '../support/shapes.ts'

// A message of the import's log, as its warnings list it.
const importMessage = z.looseObject({
  line: z.string(),
  files: z.array(z.string()),
  importing: z.array(z.string()),
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

// Lines Godot 4.7 printed reimporting a pack FBX whose material textures are absent, and with a
// mesh node that has no surfaces.
const missingTextures = `[  16% ] reimport | sm_9mm_casing.fbx
ERROR: Resource file not found: res:// (expected type: Texture2D)
   at: _load (core/io/resource_loader.cpp:325)
ERROR: Can't open file from path 'res://art/Sidearm_Magazine_BaseColor.png'.
   at: get_file_as_bytes (core/io/file_access.cpp:907)
WARNING: FBX: Image index '0' couldn't be loaded from path: res://art/Sidearm_Magazine_BaseColor.png because there was no data to load. Skipping it.
ERROR: Condition "surfaces.is_empty()" is true. Returning: Ref<ArrayMesh>()
   at: get_mesh (scene/resources/3d/importer_mesh.cpp:860)
ERROR: Condition "mesh->get_mesh()->get_mesh().is_null()" is true. Continuing.
   at: _parse_meshes (modules/fbx/fbx_document.cpp:1003)
[ DONE ] reimport
`
const parseError = `SCRIPT ERROR: Parse Error: Cannot infer the type of "angle" variable because the value doesn't have a set type.
   at: GDScript::reload (res://vehicle.gd:243)
`

/**
 * A checkout setup has yet to import, and a context importing it with a Godot that prints `log` and
 * exits with `exitCode`.
 * @param log - The log file.
 * @param exitCode - The exit code.
 * @returns A checkout setup has yet to import.
 */
function importing(log: string, exitCode = 0) {
  const f = fixture({ 'project.godot': '[application]\n' }, { setUp: false })
  cleanup.push(f.close)
  mkdirSync(join(f.ws.root, '.tmp'), { recursive: true })
  const output = join(f.ws.root, '.tmp/output.log')
  writeFileSync(output, log)
  const godot = join(f.ws.root, '.tmp/godot')
  writeFileSync(
    godot,
    `#!/bin/sh
case "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac
while [ $# -gt 0 ]; do [ "$1" = --path ] && project=$2; shift; done
cat '${output}'
mkdir -p "$project/.godot"
exit ${exitCode}
`,
  )
  chmodSync(godot, 0o755)
  const job = new Job(f.ws, 'fixture', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  return {
    ws: f.ws,
    env: { ...ownEnv(), GODOT: godot, ENGINE_RUNTIME_JOB_DIR: job.directory },
    signal: new AbortController().signal,
    job,
  }
}

inIsolation(
  'an import whose Godot exits 0 but logs a script error fails naming the line and its file',
  async () => {
    const error = await importProject(importing(missingTextures + parseError)).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(ToolError)
    const { code, message } = instance(ToolError, error)
    expect(code).toBe('IMPORT_FAILED')
    expect(message).toContain('Cannot infer the type of "angle"')
    expect(message).toContain('res://vehicle.gd:243')
    expect(message).not.toContain('Sidearm')
  },
  testLimitMs,
)

inIsolation(
  "an import that logs only a model's missing textures passes, warning of them and the model",
  async () => {
    const result = z
      .looseObject({ imported: z.boolean(), warnings: z.array(importMessage) })
      .parse(await importProject(importing(missingTextures)))
    expect(result.imported).toBe(true)
    expect(result.warnings.map((warning) => [warning.files, warning.importing])).toContainEqual([
      ['res://art/Sidearm_Magazine_BaseColor.png'],
      ['sm_9mm_casing.fbx'],
    ])
  },
  testLimitMs,
)

inIsolation(
  'an import that logs only errors the project knows about passes, warning of each',
  async () => {
    const line = "ERROR: Object 'Player' already has member 'play'."
    const ctx = importing(`${line}\n   at: bind (core/object.cpp:1)\n`)
    const engine = { knownErrors: [{ line, reason: "the add-on's bug #26" }] }
    writeFileSync(join(ctx.ws.root, 'godot-cli.json'), JSON.stringify({ engine }))
    const result = z
      .looseObject({ imported: z.boolean(), warnings: z.array(importMessage) })
      .parse(await importProject(ctx))
    expect(result.imported).toBe(true)
    expect(result.warnings.map((warning) => warning.line)).toEqual([line])
  },
  testLimitMs,
)

inIsolation(
  'an import whose Godot exits non-zero fails naming the exit, with the end of its output',
  async () => {
    const error = await importProject(importing('Godot crashed here.\n', 3)).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(ToolError)
    const { code, message, details } = instance(ToolError, error)
    expect(code).toBe('IMPORT_FAILED')
    expect(message).toContain('exited 3')
    const { attempts } = z
      .looseObject({ attempts: z.array(z.looseObject({ output: z.string().optional() })) })
      .parse(details)
    expect(attempts.at(-1)?.output).toContain('Godot crashed here.')
  },
  testLimitMs,
)

inIsolation(
  "an import passes when a model's only engine errors are its missing textures and empty meshes",
  async () => {
    const result = z
      .looseObject({ warnings: z.array(importMessage), warningCount: z.number() })
      .parse(await importProject(importing(missingTextures)))
    const lines = result.warnings.map((warning) => warning.line)
    expect(lines.some((line) => line.startsWith('ERROR: Condition "surfaces'))).toBe(true)
    expect(lines.some((line) => line.startsWith('ERROR: Condition "mesh->'))).toBe(true)
    expect(result.warningCount).toBe(result.warnings.length)
  },
  testLimitMs,
)

inIsolation(
  "under a staged gate, an import that fails drops the tree's cache, and a clean one keeps it",
  async () => {
    const dropped: boolean[] = []
    for (const exitCode of [0, 3]) {
      const ctx = importing('', exitCode)
      let drop = false
      const snapshot = {
        source: ctx.ws,
        object: 'tree',
        vouched: new Map<string, number>(),
        dropCache: () => {
          drop = true
        },
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      await importProject({ ...ctx, snapshot }).catch(() => null)
      dropped.push(drop)
    }
    expect(dropped).toEqual([false, true])
  },
  testLimitMs,
)
