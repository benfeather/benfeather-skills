import { join } from 'node:path'

import { holderGone, readOwner } from 'dev-runtime'

/**
 * Whether a parent process holds the checkout lease at `directory` and handed it to the process
 * that sees `env` (leaseHandover): GODOT_DEV_LEASE_HELD names the lease's live holder.
 */
export function handedOver(
  directory: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const held = env['GODOT_DEV_LEASE_HELD']
  if (held === undefined || held === '') return false
  const owner = readOwner(directory)
  return owner?.token === held && !holderGone(join(directory, 'owner.json'), owner)
}
