// What a scene shot's MEMORY_LIMIT says took the memory, and the cheaper way to draw it.
import { detailsObject, ToolError } from '@benfeather-skills/engine-runtime'

const reasons = {
  software:
    "Drawn in software, the renderer's memory is this process's: llvmpipe keeps every pipeline it compiles (one per material and pass, as each first draws) and every texture in RAM, so a large scene with many materials can outgrow the limit at any resolution while it builds well within it headless. Shoot it with --render gpu, or raise GODOT_DEV_MEMORY_GB for this run.",
  gpu: "Drawn on the GPU, the textures and pipelines sit on the card, so the scene's own build likely took it: measure that with a headless engine run that instances the scene.",
} as const

/**
 * The error a scene shot fails with when its run threw `error`: a MEMORY_LIMIT gains what likely
 * took the memory for the render it drew with, and what to try instead; any other error is kept.
 *
 * @param error - What the shot's run threw.
 * @param render - How the shot drew.
 * @returns The error to throw.
 */
export function shotMemoryLimit(error: unknown, render: keyof typeof reasons): unknown {
  if (!(error instanceof ToolError) || error.code !== 'MEMORY_LIMIT') return error
  return new ToolError(
    error.code,
    `${error.message} ${reasons[render]}`,
    { ...detailsObject(error.details), render },
    { retryable: error.retryable, cause: error },
  )
}
