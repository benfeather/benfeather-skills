import { files } from 'dev-runtime'

import { auditAssets } from '../checks/asset-audit.ts'
import { advice, checkLinks, failOn } from '../checks/checks.ts'
import { failOverBudget, stagesBudgetedDoc } from '../checks/doc-budgets.ts'
import { checkLibrary, checkNames } from '../checks/names.ts'
import { config } from '../core/config.ts'
import { firstParty } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { unregisteredScenarios } from '../scenario/registry.ts'

/** Every Markdown page's links. */
function links(ctx: Context): unknown {
  const problems = checkLinks(
    ctx.ws,
    files(ctx.ws).filter((p) => firstParty(p) && p.endsWith('.md')),
  )
  return failOn(problems, 'LINKS_FAILED', advice.links)
}

/** The credits audit when the profile keeps credits, and the asset library's checks. */
function assets(ctx: Context): unknown {
  const audit =
    (config(ctx.ws).policies.creditsFile ?? '') === '' ? { problems: [] } : auditAssets(ctx.ws)
  failOn(
    [...audit.problems, ...checkLibrary(ctx.ws)],
    'ASSETS_FAILED',
    `${advice.assets} ${advice.library}`,
  )
  return audit
}

/** The doc budgets' step: in a commit's gate (staged), only when it stages a budgeted doc. */
function docs(ctx: Context, staged: boolean): { name: string; action: () => unknown }[] {
  const checks =
    config(ctx.ws).policies.docBudgets !== undefined && (!staged || stagesBudgetedDoc(ctx.ws))
  if (!checks) return []
  return [{ name: 'docs', action: () => failOverBudget(ctx.ws) }]
}

/**
 * The gate's policy steps the profile turns on, by name: names, links (always), the scenarios'
 * recipes, assets and the doc budgets.
 */
export function policySteps(
  ctx: Context,
  staged = false,
): { name: string; action: () => unknown }[] {
  const { policies } = config(ctx.ws)
  const keepsAssets = (policies.creditsFile ?? '') !== '' || (policies.libraryPath ?? '') !== ''
  return [
    ...(policies.names
      ? [{ name: 'names', action: () => failOn(checkNames(ctx.ws), 'NAMES_FAILED', advice.names) }]
      : []),
    // Other operations ignore a key their toolkit doesn't know, with a warning; the gate fails it.
    { name: 'profile', action: () => (config(ctx.ws, true), null) },
    { name: 'links', action: () => links(ctx) },
    ...(config(ctx.ws).scenarios
      ? [
          {
            name: 'scenarios',
            action: () =>
              failOn(unregisteredScenarios(ctx.ws), 'SCENARIOS_UNREGISTERED', advice.scenarios),
          },
        ]
      : []),
    ...(keepsAssets ? [{ name: 'assets', action: () => assets(ctx) }] : []),
    ...docs(ctx, staged),
  ]
}
