import { expect, it } from 'vitest'

import { godotArgs, godotWords } from '../../src/core/godot-args.ts'

it("reads Godot's own flags before its --, and leaves the words after it to the script", () => {
  const args = godotArgs(['--path', 'game', '-s', 'res://x.gd', '--', '--headless', '-e'])
  expect(args).toMatchObject({ headless: false, script: 'res://x.gd', mode: { kind: 'run' } })
  expect(args.project).toBe('game')
  expect(args.user).toEqual(['--headless', '-e'])
})

it('gives back the command line it parsed, with a changed script or drawing in its place', () => {
  const words = ['--path', '.', '--script', 'res://x.gd', '--', 'a', '--b']
  const args = godotArgs(words)
  expect(godotArgs(godotWords(args))).toEqual(args)
  const changed = godotWords({ ...args, script: 'res://runner.gd', headless: true })
  expect(godotArgs(changed)).toEqual({ ...args, script: 'res://runner.gd', headless: true })
})

it('names the mode a command line starts and the flag that chose it', () => {
  expect(godotArgs(['-e', '--path', '.']).mode).toEqual({ kind: 'editor', flag: '-e' })
  expect(godotArgs(['--import']).mode.kind).toBe('import')
  expect(godotArgs(['--export-release', 'Linux', 'out']).mode.kind).toBe('export')
})

it("finds the project by --path, else by a project.godot argument's folder", () => {
  expect(godotArgs(['-e', '/srv/game/project.godot']).project).toBe('/srv/game')
  expect(godotArgs(['-e']).project).toBeUndefined()
})

it("reads the editor's --lsp-port, ignoring one that is no port", () => {
  expect(godotArgs(['-e', '--lsp-port', '6123']).lspPort).toBe(6123)
  expect(godotArgs(['-e', '--lsp-port', 'x']).lspPort).toBeUndefined()
})
