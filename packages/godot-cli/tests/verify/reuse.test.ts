// The staged gate on a project in a subfolder: a commit of only the repository's own files passes
// without judging the project, before anything a judged commit needs is checked or taken; one
// touching the project is judged, and meets each of those.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, type Workspace } from 'dev-runtime'
import { expect, it } from 'vitest'

import { lease } from '../../src/core/locks.ts'
import { concludingMergeVariable } from '../../src/setup/concluding-merge.ts'
import { defined, inSubfolder, projectFolderName, useFixtures } from '../support/fixtures.ts'
import { type Env, inProcess } from '../support/in-process.ts'

const fixture = useFixtures()

/** A subfolder project, holding `files`, and the commit hook's gate run from its folder. */
function subfolderProject(files: Readonly<Record<string, string>> = {}) {
  const f = fixture(inSubfolder(files))
  const project = join(f.ws.root, projectFolderName)
  const stage = (path: string, text: string) => {
    f.write(path, text)
    git(f.ws.root, ['add', path])
  }
  const gate = (env: Env = process.env, input: Readonly<Record<string, unknown>> = {}) =>
    inProcess(project, 'verify', { staged: true, ...input }, env)
  return { f, project, stage, gate }
}

it("a commit wholly outside a subfolder project passes the commit hook's gate without judging it", async () => {
  const { stage, gate } = subfolderProject()
  stage('README.md', '# Fixture\n\nMore.\n')
  const result = await gate()
  expect(result.error).toBeNull()
  expect(JSON.stringify(result.data)).toContain(`${projectFolderName}/`)
})

it("a commit touching a subfolder project is judged by the commit hook's gate", async () => {
  const { stage, gate } = subfolderProject()
  stage(`${projectFolderName}/main.gd`, 'extends Node\n')
  expect((await gate()).error?.code).toBe('SETUP_REQUIRED')
})

it('a commit moving a file out of a subfolder project is judged, as it changes the project', async () => {
  const { f, gate } = subfolderProject({ 'main.gd': 'extends Node\n' })
  git(f.ws.root, ['mv', `${projectFolderName}/main.gd`, 'main.gd'])
  expect((await gate()).error?.code).toBe('SETUP_REQUIRED')
})

/** How a gate learns its commit concludes a merge: the environment that says so, made in `ws`. */
const concluding: Readonly<Record<string, (ws: Workspace) => Env>> = {
  'the pre-merge-commit hook says so': () => ({ ...process.env, [concludingMergeVariable]: '1' }),
  'git holds MERGE_HEAD': (ws) => {
    writeFileSync(join(ws.commonDir, 'MERGE_HEAD'), `${git(ws.root, ['rev-parse', 'HEAD'])}\n`)
    return { ...process.env, [concludingMergeVariable]: undefined }
  },
}

// A merge's commit is judged whatever it stages: what it brings into the project is not staged.
it.each(Object.keys(concluding))(
  'a commit outside a subfolder project that concludes a merge is judged: %s',
  async (how) => {
    const { f, stage, gate } = subfolderProject()
    stage('README.md', '# Fixture\n\nMore.\n')
    const env = defined(concluding[how], how)(f.ws)
    expect((await gate(env)).error?.code).toBe('SETUP_REQUIRED')
  },
)

/** A project profile, as its godot-dev.json holds it. */
const profile = (settings: Readonly<Record<string, unknown>>) => ({
  'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none', ...settings }),
})

/** The environment with a `nix` that fails first on PATH, outside any dev shell. */
function failingNix(root: string): Env {
  const bin = join(root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'nix'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(bin, 'nix'), 0o755)
  return {
    ...process.env,
    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
    GODOT_DEV_SHELL: undefined,
    GODOT_DEV_NO_NIX: undefined,
  }
}

/**
 * What a judged gate needs before it runs, each as a state that refuses it: the project's files,
 * the environment (given the repository's root) and input that bring the state about, anything to
 * hold meanwhile, and the code the gate fails with.
 */
type Prerequisite = Readonly<{
  files?: Readonly<Record<string, string>>
  env?: (root: string) => Env
  input?: Readonly<Record<string, unknown>>
  hold?: (project: string) => Promise<() => void>
  code: string
}>

const prerequisites: Readonly<Record<string, Prerequisite>> = {
  'the disk is under its floor': {
    files: profile({ disk: { floorGB: 1e9 } }),
    code: 'LOW_DISK',
  },
  "the memory floor is beyond the machine's memory": {
    env: () => ({ ...process.env, GODOT_DEV_MEMORY_FLOOR_GB: '1e9' }),
    code: 'MEMORY_FLOOR_UNREACHABLE',
  },
  'another job holds the checkout lease': {
    input: { wait: 0 },
    hold: (project) => lease(join(project, '.tmp/godot-dev/locks/workspace'), 'scenario run'),
    code: 'RESOURCE_BUSY',
  },
  "the project's dev shell fails to build": {
    files: profile({ devShell: 'nix' }),
    env: failingNix,
    code: 'DEVSHELL_UNAVAILABLE',
  },
}

it.each(Object.keys(prerequisites))(
  'while %s, a commit outside a subfolder project passes at once, and one in it is refused',
  async (state) => {
    const { files, env, input, hold, code } = defined(prerequisites[state], state)
    const { f, project, stage, gate } = subfolderProject(files)
    const release = await hold?.(project)
    try {
      stage('README.md', '# Fixture\n\nMore.\n')
      const outside = await gate(env?.(f.ws.root), input)
      expect(outside.error).toBeNull()
      expect(outside.jobId).toBeNull()
      stage(`${projectFolderName}/main.gd`, 'extends Node\n')
      expect((await gate(env?.(f.ws.root), input)).error?.code).toBe(code)
    } finally {
      release?.()
    }
  },
)
