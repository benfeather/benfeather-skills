// The file through which any process asks a job's owner to cancel it.

import { join } from 'node:path'

/** A job's cancel request, in its folder `directory`, which its owner polls for (Job). */
export const cancelRequest = (directory: string): string => join(directory, 'cancel.json')
