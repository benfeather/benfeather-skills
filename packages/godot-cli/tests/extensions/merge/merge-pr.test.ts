import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
// The PR merge opens and merges, and a PR held for the human's sign-off.
import { afterEach, expect, it } from 'vitest'

import { defined } from '../../support/fixtures.ts'
import {
  cleanup,
  commit,
  land,
  merge,
  originTip,
  pr,
  prTemplate,
  repos,
  type MergeData,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const verbs = (r: ReturnType<typeof repos>) => r.gh.calls().map((c) => c.slice(0, 2).join(' '))

it('merge opens the PR and merges it, waiting on no check', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { ...pr, noRefresh: true })
  expect(result.error).toBeNull()
  expect((result.data as MergeData).state).toBe('merged')
  expect(verbs(r)).toEqual([
    'repo view',
    'pr list',
    'issue view',
    'pr create',
    'pr merge',
    'repo view',
  ])
})

it.each([
  ['no ref', undefined],
  ['an empty name', ''],
])(
  'a repository whose default branch gh reports as %s is refused before anything runs',
  async (_, name) => {
    const r = repos()
    commit(r.wt, 'game/b.gd', 'extends Node\n')
    const tip = originTip(r)
    const result = await merge(r, pr, { FAKE_GH_DEFAULT: name })
    expect(result.error?.code).toBe('DEFAULT_BRANCH_UNSET')
    expect(result.error?.message).toContain('gh repo edit --default-branch')
    expect(originTip(r)).toBe(tip)
    expect(verbs(r)).toEqual(['repo view'])
  },
)

it('a human check labels the PR ready-for-human; merge stops in awaiting-human', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r, { ...pr, humanCheck: true })
  expect(result.error).toBeNull()
  const data = result.data as MergeData
  expect(data.state).toBe('awaiting-human')
  expect(data.next).toContain('approve')
  expect(r.gh.prs()[0]).toMatchObject({ state: 'OPEN', labels: ['ready-for-human'] })
  expect(verbs(r)).not.toContain('pr merge')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
  expect(existsSync(r.wt)).toBe(true)
  // A rerun before the review still waits, and needs none of the PR fields.
  expect(((await merge(r)).data as MergeData).state).toBe('awaiting-human')
  expect(r.gh.prs()).toHaveLength(1)
  // Once the human approves it, a rerun merges it with a merge commit and cleans up.
  r.gh.edit(1, { reviewDecision: 'APPROVED' })
  const approved = await merge(r)
  expect(approved.error).toBeNull()
  expect((approved.data as MergeData).state).toBe('merged')
  expect(defined(r.gh.prs()[0]).state).toBe('MERGED')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
  expect(existsSync(r.wt)).toBe(false)
})

it("a rerun giving new fields or evidence rewrites the open PR's body, the rest from the run before", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.root, '.tmp'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/round1.png'), 'png')
  writeFileSync(join(r.root, '.tmp/round2.png'), 'png')
  await merge(r, { ...pr, humanCheck: true, evidence: ['.tmp/round1.png'], as: '206' })
  const first = defined(r.gh.prs()[0]).body
  // Nothing new given: the PR stays as it is.
  const same = await merge(r)
  expect((same.data as MergeData).pr).toMatchObject({ created: false, rewritten: false })
  expect(verbs(r)).not.toContain('pr edit')
  expect(defined(r.gh.prs()[0]).body).toBe(first)
  // A second sign-off round: its fields and evidence replace or join the first's, the rest stay.
  const round2 = await merge(r, { after: 'round 2 passes', evidence: ['.tmp/round2.png'] })
  expect(round2.error).toBeNull()
  expect((round2.data as MergeData).pr).toMatchObject({ created: false, rewritten: true })
  const [rewritten] = r.gh.prs()
  expect(rewritten).toMatchObject({ number: 1, title: 'Land agent', labels: ['ready-for-human'] })
  expect(defined(rewritten).body).toStartWith('Closes #34\n')
  expect(defined(rewritten).body).toContain('round 2 passes')
  expect(defined(rewritten).body).not.toContain('the test passes')
  expect(defined(rewritten).body).toContain('run --dev and shoot')
  expect(defined(rewritten).body).toContain(
    '`.tmp/round1.png` pinned at `.tmp/evidence/206/round1.png`',
  )
  expect(defined(rewritten).body).toContain(
    '`.tmp/round2.png` pinned at `.tmp/evidence/206/round2.png`',
  )
  // Once it lands, the fields kept for a rerun go.
  r.gh.edit(1, { reviewDecision: 'APPROVED' })
  expect(((await merge(r, { keep: true })).data as MergeData).state).toBe('merged')
  expect(existsSync(join(r.root, '.git/worktrees/agent/godot-dev-merge.json'))).toBe(false)
})

it('rewriting an open PR whose fields were not kept needs them all, before the push', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  await merge(r, { ...pr, humanCheck: true })
  rmSync(join(r.root, '.git/worktrees/agent/godot-dev-merge.json'))
  commit(r.wt, 'game/c.gd', 'extends Node\n')
  const result = await merge(r, { after: 'round 2 passes' })
  expect(result.error?.code).toBe('PR_FIELDS_REQUIRED')
  expect(result.error?.message).toContain('rewriting its body needs title, summary, before')
  expect(git(r.origin, ['rev-parse', 'agent'])).not.toBe(git(r.wt, ['rev-parse', 'HEAD']))
  expect(verbs(r)).not.toContain('pr edit')
})

it("without branch protection, another's approving review is the sign-off, not the author's", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  expect(((await merge(r, { ...pr, humanCheck: true })).data as MergeData).state).toBe(
    'awaiting-human',
  )
  // gh's reviewDecision stays empty on a repository with no required reviews.
  const review = (login: string, state: string) => ({ author: { login }, state })
  r.gh.edit(1, { latestReviews: [review('agent', 'APPROVED'), review('ben', 'COMMENTED')] })
  expect(((await merge(r)).data as MergeData).state).toBe('awaiting-human')
  r.gh.edit(1, { latestReviews: [review('agent', 'APPROVED'), review('ben', 'APPROVED')] })
  const approved = await merge(r)
  expect(approved.error).toBeNull()
  expect((approved.data as MergeData).state).toBe('merged')
  expect(defined(r.gh.prs()[0]).state).toBe('MERGED')
})

it('a one-way door needs the sign-off too; a rerun merges once the label is removed', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const first = await merge(r, { ...pr, door: 'one-way' })
  expect((first.data as MergeData).state).toBe('awaiting-human')
  expect(defined(r.gh.prs()[0]).labels).toEqual(['ready-for-human'])
  r.gh.edit(1, { labels: [] })
  const second = await merge(r)
  expect(second.error).toBeNull()
  expect((second.data as MergeData).state).toBe('merged')
})

it('an environment issue is fixed, any other closed: Fixes #n or Closes #n', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { ...pr, closes: [35, 34] }, { FAKE_GH_ENVIRONMENT: '35' })
  expect(result.error).toBeNull()
  expect(defined(r.gh.prs()[0]).body).toStartWith('Fixes #35\nCloses #34\n\n## Summary')
})

it('a chunk of a ticket refs it without closing it: Part of #n after the closing lines', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const chunk = await merge(r, { ...pr, closes: [], refs: [149] })
  expect(chunk.error).toBeNull()
  expect(defined(r.gh.prs()[0]).body).toStartWith('Part of #149\n\n## Summary')
  const r2 = repos()
  commit(r2.wt, 'game/b.gd', 'extends Node\n')
  expect((await merge(r2, { ...pr, closes: [34], refs: [149, 150] })).error).toBeNull()
  expect(defined(r2.gh.prs()[0]).body).toStartWith(
    'Closes #34\nPart of #149\nPart of #150\n\n## Summary',
  )
})

it("the PR body fills the main checkout's template as it is, naming a field merge lacks", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, prTemplate, 'Closes #\n\n## Risk\n\n**Rollback:** <!-- how -->\n')
  const unknown = await merge(r, pr)
  expect(unknown.error?.code).toBe('PR_TEMPLATE_FIELD')
  expect(unknown.error?.message).toContain('Rollback')
  const template = [
    'Closes #',
    '',
    '## Merge Danger',
    '',
    'Read this first.',
    '',
    '**Blast Radius:** <!-- a word -->',
    '',
    '## Summary',
    '',
    '<!-- the view -->',
    '',
  ].join('\n')
  land(r, prTemplate, template)
  expect((await merge(r, pr)).error).toBeNull()
  expect(defined(r.gh.prs()[0]).body).toBe(
    'Closes #34\n\n## Merge Danger\n\nRead this first.\n\n**Blast Radius:** tools\n\n## Summary\n\nagent\n  lands\n',
  )
})
