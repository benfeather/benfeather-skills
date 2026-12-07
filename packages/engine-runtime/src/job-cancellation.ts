import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { readJson } from './json-file.ts'
import { ToolError } from './tool-error.ts'

const request = z.object({
  requestedAt: z.string().optional(),
  pid: z.number().int().positive().optional(),
  namespace: z.string().optional(),
})

/** A stop request and the requester metadata available in its record. */
export type CancelRequest = z.infer<typeof request>

/**
 * A job's cancel request, in its folder `directory`, which its owner polls for (Job).
 * @param directory - The job's folder.
 * @returns The request's path.
 */
export const cancelRequest = (directory: string): string => join(directory, 'cancel.json')

/**
 * Reads the stop request, preserving requests from older writers whose caller is unknown.
 * @param directory - The job's folder.
 * @returns The request, or undefined without one.
 */
export function readCancelRequest(directory: string): CancelRequest | undefined {
  const path = cancelRequest(directory)
  if (!existsSync(path)) return undefined
  try {
    return request.safeParse(readJson<unknown>(path)).data ?? {}
  } catch {
    return {}
  }
}

/** How the job observed cancellation, independently of any request left by a caller. */
export type JobCancellation =
  | { readonly kind: 'signal'; readonly signal: 'SIGTERM' | 'SIGINT' | 'SIGHUP' }
  | { readonly kind: 'parent-exited'; readonly pid: number }
  | { readonly kind: 'job-request' | 'wrapper-ended' | 'unknown' }

/** An abort reason that carries the shutdown event the job owner actually observed. */
export class ShutdownError extends ToolError {
  readonly shutdown: Extract<JobCancellation, { kind: 'signal' | 'parent-exited' }>

  constructor(shutdown: ShutdownError['shutdown']) {
    super(
      'CANCELLED',
      shutdown.kind === 'signal'
        ? `Received ${shutdown.signal} (sender unknown).`
        : `Parent process ${shutdown.pid} exited.`,
    )
    this.shutdown = shutdown
  }
}
