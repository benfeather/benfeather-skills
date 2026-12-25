import { recheckLines } from './format-rechecks.ts'
import { loadFixture } from './load-fixture.ts'
import { recheck } from './recheck.ts'
import type { CheckContext } from './run-checks.ts'

/**
 * Rechecks a fixture's runs, as `skill-evals recheck` does.
 *
 * @param fixtureDir - The fixture folder.
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param context - Commands, clock, parent environment and who answers asked checks.
 * @returns What was rechecked, as Markdown.
 * @throws EvalsError as `recheck` does, and `bad-fixture` when the folder isn't a valid fixture.
 */
export async function recheckCommand(
  fixtureDir: string,
  runsDir: string,
  context: CheckContext,
): Promise<string> {
  const fixture = await loadFixture(fixtureDir, context.exec)
  const { registration, rechecks, setAside } = await recheck(fixture, runsDir, context)
  return [
    `# ${fixture.name}\n`,
    ...recheckLines(rechecks, registration),
    ...setAside.map((name) => `- Scorecard set aside, to be made again: ${name}`),
  ].join('\n')
}
