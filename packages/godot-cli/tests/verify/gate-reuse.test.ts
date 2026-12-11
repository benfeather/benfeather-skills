// A gate on a tree an earlier gate passed stands on that pass rather than running again.
import { expect, it } from 'vitest'
import { z } from 'zod'

import { checkoutTree } from '../../src/verify/passes.ts'
import { gateReuse, gateText } from '../../src/verify/reuse.ts'
import { useFixtures, defined } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()
const checkout = (version?: string) => passCheckout(fixture, version)

const gate = { files: [], changed: false, noGodot: true, staged: false, scenarios: [] }

it("a full gate's pass covers a narrower gate on the same tree, unless fresh", () => {
  const { ctx, id } = checkout()
  gateReuse(ctx, { ...gate, noGodot: false }).keep()
  const snapshot = { source: ctx.ws, object: defined(checkoutTree(ctx.ws)) }
  expect(gateReuse(ctx, { ...gate, staged: true }, snapshot).earlier?.job).toBe(id)
  expect(gateReuse(ctx, { ...gate, files: ['README.md'] }).earlier?.job).toBe(id)
  expect(gateReuse(ctx, { ...gate, changed: true }).earlier?.job).toBe(id)
  expect(gateReuse(ctx, { ...gate, staged: true, fresh: true }, snapshot).earlier).toBeUndefined()
  expect(gateReuse(ctx, { ...gate, scenarios: ['smoke'] }).earlier).toBeUndefined()
})

it('verify on a tree it passed returns that pass, naming its job; --fresh runs it again', async () => {
  const { f, env } = checkout()
  const input = { files: ['README.md'], noGodot: true }
  const first = await inProcess(f.ws.root, 'verify', input, env)
  expect(first.ok).toBe(true)
  expect(
    z.looseObject({ steps: z.array(z.unknown()) }).parse(first.data).steps.length,
  ).toBeGreaterThan(0)
  const second = await inProcess(f.ws.root, 'verify', input, env)
  const data = z
    .looseObject({
      verdict: z.looseObject({ outcome: z.string(), line: z.string() }),
      steps: z.array(z.unknown()),
      reused: z.looseObject({ job: z.string() }),
    })
    .parse(second.data)
  // It ran no step, standing on the earlier pass, and says so.
  expect([data.verdict.outcome, data.steps, data.reused.job]).toEqual([
    'nothing ran',
    [],
    first.jobId,
  ])
  expect(data.verdict.line).toBe(`nothing ran: job ${first.jobId} passed this tree`)
  expect(gateText(data)).toMatch(
    new RegExp(`^Reused job ${first.jobId}'s pass .*--fresh runs the gate again\\.$`, 'u'),
  )
  const fresh = await inProcess(f.ws.root, 'verify', { ...input, fresh: true }, env)
  expect(z.looseObject({ reused: z.unknown().optional() }).parse(fresh.data).reused).toBeUndefined()
  expect(gateText(fresh.data)).toMatch(/^ok {4}format[^]*\n\d+ of \d+ steps passed; ok format/u)
  f.write('README.md', '# Edited\n')
  const edited = await inProcess(f.ws.root, 'verify', input, env)
  expect(
    z.looseObject({ reused: z.unknown().optional() }).parse(edited.data).reused,
  ).toBeUndefined()
})
