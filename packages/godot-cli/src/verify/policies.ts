import { files } from '@benfeather-skills/engine-runtime'

import { advice, failOn } from '../checks/checks.ts'
import { checkLinks } from '../checks/links.ts'
import { checkNames } from '../checks/names.ts'
import { textureAudit } from '../checks/texture-imports.ts'
import { config } from '../core/config.ts'
import { firstParty } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { unregisteredScenarios } from '../scenario/registry.ts'

/**
 * Every Markdown page's links.
 * @param ctx - The operation's context.
 * @returns Every Markdown page's links.
 */
function links(ctx: Context): unknown {
  const problems = checkLinks(
    ctx.ws,
    files(ctx.ws).filter((p) => firstParty(p) && p.endsWith('.md')),
  )
  return failOn(problems, 'LINKS_FAILED', advice.links)
}

/**
 * The gate's profile validation and the policy steps enabled by the profile.
 * @param ctx - The operation's context.
 * @returns The gate's profile validation and the policy steps enabled by the profile.
 */
export function policySteps(ctx: Context): { name: string; action: () => unknown }[] {
  const { policies, scenarios } = config(ctx.ws)
  return [
    ...(policies.names
      ? [{ name: 'names', action: () => failOn(checkNames(ctx.ws), 'NAMES_FAILED', advice.names) }]
      : []),
    // Other operations ignore a key their toolkit doesn't know, with a warning; the gate fails it.
    { name: 'profile', action: () => (config(ctx.ws, true), null) },
    ...(policies.links ? [{ name: 'links', action: () => links(ctx) }] : []),
    ...(scenarios
      ? [
          {
            name: 'scenarios',
            action: () =>
              failOn(unregisteredScenarios(ctx.ws), 'SCENARIOS_UNREGISTERED', advice.scenarios),
          },
        ]
      : []),
    ...(policies.assets
      ? [
          {
            name: 'assets',
            action: () => failOn(textureAudit(ctx.ws), 'ASSETS_FAILED', advice.assets),
          },
        ]
      : []),
  ]
}
