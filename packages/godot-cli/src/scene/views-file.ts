// A views file: the scene a photo shoot draws and its named views, each a camera and the project
// state the setup hook applies for it. scene views reads it.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { anglesOf, forwardOf, towards, type Vec3 } from './camera-aim.ts'
import { captureFileFields, vec3 } from './capture-file.ts'

const view = z
  .looseObject({
    name: z.string().regex(/^[\w.-]+$/u, 'letters, digits, _, . and - only: it names the PNG'),
    at: vec3.optional(),
    look: vec3.optional(),
    yaw: z.number().optional(),
    pitch: z.number().optional(),
    fov: z.number().gt(0).lt(180).optional(),
    concept: z.string().optional(),
  })
  .refine((given) => given.look === undefined || given.yaw === undefined, {
    message: 'give look or yaw, not both',
  })

/** One view as a views file gives it; keys of its own go to the setup hook's apply_view. */
export type View = z.infer<typeof view>

/** What a views file holds. */
export const viewsFile = z
  .strictObject({ ...captureFileFields, views: z.array(view).min(1) })
  .refine((file) => new Set(file.views.map((each) => each.name)).size === file.views.length, {
    message: 'each view needs a name of its own',
  })

/** A views file once read. */
export type ViewsFile = z.infer<typeof viewsFile>

/**
 * Where a view puts the camera: its at, looking at its look or along its yaw and pitch (level
 * north when neither); none when it has no at, for the setup hook to place it.
 * @param given - The view.
 * @returns The camera's position and look direction, or nulls.
 */
export function viewCamera(given: View): { at: Vec3 | null; forward: Vec3 | null } {
  if (given.at === undefined) return { at: null, forward: null }
  if (given.look !== undefined) return { at: given.at, forward: towards(given.at, given.look) }
  return { at: given.at, forward: forwardOf(given.yaw ?? 0, given.pitch ?? 0) }
}

/**
 * The views to shoot: every view, or those `only` names, in the file's order.
 *
 * @param file - The views file.
 * @param only - Names to keep; empty keeps all.
 * @returns The views.
 * @throws ToolError INVALID_ARGUMENT naming any name the file lacks.
 */
export function pickViews(file: ViewsFile, only: readonly string[]): readonly View[] {
  const unknown = only.filter((name) => !file.views.some((each) => each.name === name))
  if (unknown.length > 0)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `No view named ${unknown.join(', ')}; the file has ${file.views.map((each) => each.name).join(', ')}.`,
    )
  return only.length === 0 ? file.views : file.views.filter((each) => only.includes(each.name))
}

/**
 * The runner's view: its name, camera and fov, and the view itself for the hook.
 * @param given - The view.
 * @param fov - The file's fov, for a view without its own.
 * @returns The runner's view.
 */
export function jobView(given: View, fov: number): Record<string, unknown> {
  const { at, forward } = viewCamera(given)
  return { name: given.name, at, forward, fov: given.fov ?? fov, view: given }
}

/**
 * A view's camera as a caption gives it: where it stands and its yaw and pitch.
 * @param given - The view.
 * @returns The caption, or empty when the hook places it.
 */
export function viewPlace(given: View): string {
  const { at, forward } = viewCamera(given)
  if (at === null || forward === null) return ''
  const { yaw, pitch } = anglesOf(forward)
  return `(${at.map((value) => value.toFixed(1)).join(',')}) yaw ${yaw.toFixed(0)} pitch ${pitch.toFixed(0)}`
}
