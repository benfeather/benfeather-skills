import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { z } from 'zod'

import { config } from '../core/config.ts'
import { files, git, type Workspace } from '../core/context.ts'
import { define } from '../core/operations.ts'
import { failOn } from './checks.ts'
import { stagedPaths } from './staged.ts'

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
  return {
    docs: problems.filter((problem) => problem !== null),
    total: over('total', total, budgets.total),
  }
}

/** Whether the checkout is concluding a merge: git keeps MERGE_HEAD until its commit. */
function merging(ws: Workspace): boolean {
  return (
    ws.hasGit &&
    existsSync(resolve(ws.root, git(ws.root, ['rev-parse', '--git-path', 'MERGE_HEAD'])))
  )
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
 * total over its own but in a merge commit, whose sides each fit it: there the total is a note.
 */
export function failOverBudget(ws: Workspace): unknown {
  const { docs, total } = checkDocBudgets(ws)
  if (total === null || !merging(ws))
    return failOn(total === null ? docs : [...docs, total], 'DOCS_OVER_BUDGET', docsAdvice)
  failOn(docs, 'DOCS_OVER_BUDGET', docsAdvice)
  return {
    checked: true,
    note: `warning: ${total}; a merge commit passes it, and the next commit to a budgeted doc fails it until cut`,
  }
}

define({
  name: 'check docs',
  description:
    "Fail each agent doc over its size budget in tokens (a token is 4 bytes), naming it and how far over it is, and the budgeted docs' total over its own budget, which a merge commit (MERGE_HEAD present) only warns of in a note, so two branches that each fit can merge; the budgets are policies.docBudgets in godot-dev.json. Run it after editing a budgeted doc.",
  schema: z.object({}).strict(),
  handler: (ctx) => failOverBudget(ctx.ws),
})
