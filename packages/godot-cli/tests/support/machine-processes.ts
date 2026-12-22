// core/process-table.ts for a test file some of whose tests run as on Linux (likeLinux).
import { macProcesses, type ProcessEntry } from '@benfeather-skills/engine-runtime'

import { hostPlatform } from './like-linux.ts'

/**
 * The module, or on macOS one that reads this machine's processes whatever OS a test stands in, so
 * the editors a test starts are still found.
 * @param load - Loads the module.
 * @returns The module.
 */
export const machineProcesses = (
  load: () => Promise<Readonly<{ processTable: () => ProcessEntry[] | null }>>,
): ReturnType<typeof load> =>
  hostPlatform === 'darwin' ? Promise.resolve({ processTable: () => macProcesses() }) : load()
