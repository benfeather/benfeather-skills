import { ToolError } from '@benfeather-skills/engine-runtime'

/** What a scenario run passes after its --, and the game options its own flags become. */
export type ForwardedRun = Readonly<{
  names: readonly string[]
  forward: readonly string[]
  seedFlag: string
  outFlag: string
}>

const ownFlags = [
  { flag: '--seed', takes: 'N' },
  { flag: '--out', takes: 'DIR' },
] as const

/**
 * Refuses --seed or --out among the words after scenario run's --, by its own name or the game
 * option the profile passes it as: either is the operation's own flag, given before --. This is the
 * one place scenario run looks at those words; the run passes them to the game unread.
 *
 * @param run - The scenarios named, the words after --, and the profile's seedFlag and outFlag.
 * @throws ToolError SCENARIO_FLAG_AFTER_DASH, with the command written out with the flag before --.
 */
export function refuseOwnFlagsAfterDash(run: ForwardedRun): void {
  const game = { '--seed': run.seedFlag, '--out': run.outFlag }
  for (const { flag, takes } of ownFlags) {
    const names = new Set([flag, game[flag]])
    const at = run.forward.findIndex((word) => [...names].some((name) => owns(word, name)))
    const word = run.forward[at]
    if (word === undefined) continue
    const joined = word.includes('=')
    const value = joined ? word.slice(word.indexOf('=') + 1) : (run.forward[at + 1] ?? takes)
    const rest = run.forward.filter((_, i) => i !== at && (joined || i !== at + 1))
    const fixed = [
      'scenario run',
      ...run.names,
      flag,
      value,
      ...(rest.length > 0 ? ['--', ...rest] : []),
    ]
    throw new ToolError(
      'SCENARIO_FLAG_AFTER_DASH',
      `${word.split('=')[0] ?? flag} after -- is refused: the words after -- go to the game unread, and ${flag} is scenario run's own flag, which it passes the game as ${game[flag]}. Give it before --: ${fixed.join(' ')}.`,
    )
  }
}

const owns = (word: string, name: string) => word === name || word.startsWith(`${name}=`)
