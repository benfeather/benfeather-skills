#!/usr/bin/env bun
// Asks a Claude grader again for judgements that recorded scorecards hold, and says how often it
// gives the same `better`, by scorecard, with what each call used. It costs money: each
// judgement is a live call. The sample is the same for the same seed and scorecards.
//
//   CLAUDE_CODE_OAUTH_TOKEN=… bun packages/evals/scripts/grader-agreement.ts \
//     --call lean|tools [--sample 12] [--seed 1] [--at-once 10] [--model <id>] \
//     --out <file.jsonl> <scorecard.json>...
//
// --call tools is the grader's default call: Claude Code's own tools and system prompt, the
// prompt cache on, and the verdict written to a file; lean is the one `scorecard --lean` makes.
// Comparing each with the same recorded judgements tells the call's effect from the grader's own
// wavering. --model
// defaults to the model that gave each scorecard's judgements. A judgement --out already holds
// is not asked again.
import { createHash } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { parseArgs } from 'node:util'

import { z } from 'zod'

import { GRADER_TIMEOUT_MS } from '../src/harnesses/all.ts'
import { claudeGrader, lean } from '../src/harnesses/claude.ts'
import { judge } from '../src/judge.ts'
import { machine } from '../src/machine.ts'
import { parseJsonLines } from '../src/transcript.ts'

const BETTER = z.enum(['A', 'B', 'tie']).nullable()

const SCORECARD = z.object({
  cohorts: z.array(
    z.object({
      grader: z.string(),
      judgements: z.array(
        z.object({ a: z.string(), b: z.string(), input: z.string(), better: BETTER }),
      ),
    }),
  ),
})

const ANSWERED = z.object({
  key: z.string(),
  source: z.string(),
  recorded: BETTER,
  better: BETTER,
  usage: z.object({ costUsd: z.number().nullable() }),
})

type Answered = z.infer<typeof ANSWERED>

/** Where the CLI says how long the tokens it wrote to the prompt cache are kept. */
const CACHE_WRITES = z.object({
  type: z.literal('result'),
  usage: z.object({
    cache_creation: z.object({
      ephemeral_5m_input_tokens: z.number(),
      ephemeral_1h_input_tokens: z.number(),
    }),
  }),
})

/** One recorded judgement to ask for again. */
interface Recorded {
  readonly key: string
  readonly source: string
  readonly model: string
  readonly input: string
  readonly recorded: z.infer<typeof BETTER>
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    call: { type: 'string' },
    sample: { type: 'string', default: '12' },
    seed: { type: 'string', default: '1' },
    'at-once': { type: 'string', default: '10' },
    model: { type: 'string' },
    out: { type: 'string', default: '' },
  },
})
const { call, model, out } = values
if (out === '' || (call !== 'lean' && call !== 'tools') || positionals.length === 0) {
  throw new Error('usage: --call lean|tools --out <file.jsonl> <scorecard.json>...')
}

/**
 * Digests values, for a key or a seeded order.
 *
 * @param parts - The values.
 * @returns Their SHA-256, in hex.
 */
function digest(...parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

/**
 * Draws a scorecard's sample: its readable judgements in an order the seed fixes.
 *
 * @param file - The scorecard.
 * @returns The judgements.
 */
async function sampleOf(file: string): Promise<Recorded[]> {
  const source = `${basename(dirname(file))}/${basename(file, '.json')}`
  const { cohorts } = SCORECARD.parse(JSON.parse(await readFile(file, 'utf8')))
  return cohorts
    .flatMap(({ grader, judgements }) =>
      judgements
        .filter(({ better }) => better !== null)
        .map(({ a, b, input, better }) => {
          const asked = model ?? grader.split(' ').at(-1) ?? ''
          return {
            rank: digest(values.seed, a, b),
            key: digest(call, asked, a, b, input),
            source,
            model: asked,
            input,
            recorded: better,
          }
        }),
    )
    .toSorted((one, other) => (one.rank < other.rank ? -1 : 1))
    .slice(0, Number(values.sample))
}

/**
 * Asks for one judgement and appends the answer.
 *
 * @param each - The recorded judgement.
 */
async function ask(each: Recorded): Promise<void> {
  let printed = ''
  const exec: typeof machine.exec = async (command, options) => {
    const result = await machine.exec(command, options)
    if (options?.input !== undefined) printed = result.stdout
    return result
  }
  const base = call === 'lean' ? lean(claudeGrader) : claudeGrader
  const { verdict, usage } = await judge(
    each.input,
    { ...base, models: { ...base.models, standard: each.model } },
    { ...machine, exec, graderTimeoutMs: GRADER_TIMEOUT_MS },
  )
  const cacheWrites = parseJsonLines(printed)
    .map((event) => CACHE_WRITES.safeParse(event).data)
    .find((event) => event !== undefined)?.usage.cache_creation
  const { input, ...kept } = each
  const entry = { call, ...kept, inputChars: input.length, ...verdict, usage, cacheWrites }
  await appendFile(out, `${JSON.stringify(entry)}\n`)
}

/**
 * Reads the answers `--out` holds.
 *
 * @returns Each, by its key.
 */
async function answered(): Promise<Map<string, Answered>> {
  const text = await readFile(out, 'utf8').catch(() => '')
  const lines = parseJsonLines(text).map((line) => ANSWERED.parse(line))
  return new Map(lines.map((line) => [line.key, line]))
}

/**
 * Adds up what answers cost.
 *
 * @param answers - The answers.
 * @returns US dollars.
 */
function costOf(answers: readonly Answered[]): number {
  return answers.reduce((sum, { usage }) => sum + (usage.costUsd ?? 0), 0)
}

/**
 * Prints how often answers match the recorded ones.
 *
 * @param name - What the answers are of.
 * @param answers - The answers.
 */
function report(name: string, answers: readonly Answered[]): void {
  const readable = answers.filter(({ better }) => better !== null)
  const same = readable.filter(({ better, recorded }) => better === recorded).length
  const share = Math.round((100 * same) / readable.length)
  const unreadable = answers.length - readable.length
  const mean = (costOf(answers) / answers.length).toFixed(4)
  process.stdout.write(
    `${name}: ${same} of ${readable.length} the same (${share}%), ${unreadable} unreadable, mean $${mean}\n`,
  )
}

const sample = (await Promise.all(positionals.map((file) => sampleOf(file)))).flat()
const before = await answered()
const queue = sample.filter(({ key }) => !before.has(key))
const askers = Array.from({ length: Number(values['at-once']) }, async () => {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each asker holds one live call at a time
    await ask(next)
  }
})
await Promise.all(askers)

const after = await answered()
const answers = sample.flatMap(({ key }) => after.get(key) ?? [])
for (const [source, group] of Map.groupBy(answers, (each) => each.source)) report(source, group)
report('all', answers)
process.stdout.write(`the sample cost $${costOf(answers).toFixed(2)}\n`)
