import { statSync } from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { define } from '../core/operations.ts'
import { stagedPaths } from '../verify/staged.ts'
import { failOn } from './checks.ts'

/** A file's size in tokens, estimated as 4 bytes a token. */
function tokens(ws: Workspace, path: string): number {
  return Math.ceil(statSync(join(ws.root, path)).size / 4)
}

/** The problem with a size over its budget, or null within it. */
function over(name: string, size: number, budget: number | undefined): string | null {
  if (budget === undefined || size <= budget) return null
  return `${name}: ${size} tokens, ${size - budget} over its budget of ${budget}`
}

/**
 * Each budgeted doc over its budget in the profile, with its size and how far over it is, and the
 * budgeted docs' total over its own, each file counted once.
 */
function checkDocBudgets(ws: Workspace): { docs: string[]; total: string | null } {
  const budgets = config(ws).policies.docBudgets
  if (budgets === undefined) return { docs: [], total: null }
  const all = files(ws)
  const sizes = new Map<string, number>()
  const problems: (string | null)[] = []
  for (const [pattern, budget] of Object.entries(budgets.files)) {
    const glob = new Bun.Glob(pattern)
    const matched = all.filter((p) => glob.match(p))
    if (matched.length === 0)
      problems.push(
        `${pattern}: no file matches this budget; budget the doc where it is now, or drop the entry`,
      )
    for (const path of matched) {
      const size = sizes.get(path) ?? tokens(ws, path)
      sizes.set(path, size)
      problems.push(over(path, size, budget))
    }
  }
  const total = [...sizes.values()].reduce((sum, size) => sum + size, 0)
  const overTotal = over('total', total, budgets.total)
  return {
    docs: problems.filter((problem) => problem !== null),
    total: overTotal === null ? null : `${overTotal}, from ${largestFirst(sizes)}`,
  }
}

/** The budgeted docs with their sizes, largest first, as the total's problem names them. */
function largestFirst(sizes: ReadonlyMap<string, number>): string {
  return [...sizes]
    .toSorted(([, a], [, b]) => b - a)
    .map(([path, size]) => `${path} ${size}`)
    .join(', ')
}

/**
 * Whether a commit's gate checks the doc budgets: when it stages a budgeted doc or the profile, or
 * git can't say what it stages.
 */
export function stagesBudgetedDoc(ws: Workspace): boolean {
  const budgets = config(ws).policies.docBudgets
  if (budgets === undefined) return false
  const paths = stagedPaths(ws)
  if (paths === undefined || paths.length === 0) return true
  const globs = Object.keys(budgets.files).map((pattern) => new Bun.Glob(pattern))
  return paths.some((path) => path === 'godot-dev.json' || globs.some((g) => g.match(path)))
}

const docsAdvice =
  'Cut each doc named to its budget in godot-dev.json (policies.docBudgets): say each thing once, and leave to a tool its own description.'

/**
 * Check docs, and the gate's docs step: fails DOCS_OVER_BUDGET naming each doc over budget, and the
 * total over its own with every budgeted doc's size. A merge commit fails it too, though its sides
 * each fit: whoever merges cuts it, not the next commit to a doc.
 */
export function failOverBudget(ws: Workspace): { checked: true } {
  const { docs, total } = checkDocBudgets(ws)
  return failOn(total === null ? docs : [...docs, total], 'DOCS_OVER_BUDGET', docsAdvice)
}

define({
  name: 'check docs',
  description:
    "Fail each agent doc over its size budget in tokens (a token is 4 bytes), naming it and how far over it is, and the budgeted docs' total over its own budget, with each budgeted doc's size, largest first; a merge commit fails it too, though its sides each fit, so whoever merges cuts it; the budgets are policies.docBudgets in godot-dev.json. Run it after editing a budgeted doc.",
  schema: z.object({}).strict(),
  handler: (ctx) => failOverBudget(ctx.ws),
})
