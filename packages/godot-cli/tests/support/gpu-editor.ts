// A worktree whose fake editor names the device it draws with, and who holds the GPU lease.
import { gpuPool, poolStatus, type Result } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { editorWorktree, type editorProject } from './editor-project.ts'
import type { Fakes } from './fakes.ts'
import { unhurriedS } from './fixtures.ts'
import { inProcess } from './in-process.ts'

/** A worktree, its fake engine, and an editor operation run in it, a start given unhurriedS. */
export type EditorWorktree = Readonly<{
  f: Fakes
  root: string
  op: (name: string, input?: object, env?: Readonly<Record<string, string>>) => Promise<Result>
}>

let made = 0

/**
 * A worktree whose fake editor prints `renderer` as it opens.
 * @param main - The project to add it to.
 * @param renderer - The line, as Godot prints it; none for an empty one.
 * @param onClose - Gets what stops its editors.
 * @returns The worktree.
 */
export function gpuWorktree(
  main: ReturnType<typeof editorProject>,
  renderer: string,
  onClose: (close: () => void) => void,
): EditorWorktree {
  const { root: project, f } = main
  made += 1
  const root = editorWorktree(project, `side-${String(made)}`, onClose)
  const op: EditorWorktree['op'] = (name, input = {}, env = {}) =>
    inProcess(
      root,
      `editor ${name}`,
      name === 'start' ? { timeout: unhurriedS, ...input } : input,
      // Room for two editors' drawn claims on any machine.
      f.env({ FAKE_RENDERER: renderer, ENGINE_RUNTIME_MEMORY_BUDGET_GB: '64', ...env }),
    )
  return { f, root, op }
}

/**
 * Who holds the machine's GPU lease now.
 * @returns Each live holder's operation and checkout.
 */
export const gpuHolders = (): { operation: string; checkout: string }[] =>
  poolStatus(gpuPool())
    .holders.filter((each) => each.stale !== true)
    .map(({ operation, checkout }) => ({ operation, checkout }))

/**
 * The process of the editor a start or a restart opened.
 * @param result - Its result.
 * @returns The pid.
 */
export const editorPid = (result: Result): number =>
  z.looseObject({ registry: z.looseObject({ pid: z.number() }) }).parse(result.data).registry.pid
