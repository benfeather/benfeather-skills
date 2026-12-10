// The profile's scenarios block: the manifest, the runner and how the copies play.
import { z } from 'zod'

export const scenariosSchema = z
  .object({
    manifest: z.string(),
    runner: z.string(),
    hostReadyPattern: z.string().default('Hosting'),
    commonArgs: z.array(z.string()).default([]),
    portFlag: z.string().default('--port'),
    peersFlag: z.string().optional(),
    roleEnvironment: z
      .string()
      .default('GODOT_CLI_ROLE')
      .describe(
        "The environment variable that gives each copy of a scenario run its role: host, client, or early for each extra client that joins first. A driver reads it to play its copy's part. Default GODOT_CLI_ROLE.",
      ),
    suites: z.record(z.string(), z.array(z.string())).default({}),
    smokeWhen: z
      .array(z.string())
      .default(['**'])
      .describe(
        "Globs of the paths whose change makes merge play the whole smoke suite, as affected-scenario discovery can't see what they reach: the main scene, the autoloads, networking and spawning, the scenarios and the tools. A branch changing none of them plays the scenarios scenario affected names for its diff, or none when it names none (a docs-only branch). Default ['**']: every branch plays the suite.",
      ),
    checkBudget: z
      .number()
      .positive()
      .default(30)
      .describe(
        "The seconds of wall time a check scenario's run may take, counted from the host's ready line (from launch for a run played alone), so a start the machine's load slows isn't billed to it, as a check must not take minutes: its copies are stopped there and the run fails, saying to play it faster (--speed 8, a timer shortened through the game's debug commands) or mark its recipe a sweep. A sweep, or a run given --timeout or --out, isn't held to it. Default 30.",
      ),
    shotBudget: z
      .number()
      .positive()
      .default(90)
      .describe(
        "The seconds of wall time a run of a shot scenario (a recipe marked shots, not sweep) may take, as a drawn run holds the machine's GPU while it plays and every other drawn run waits: its copies are stopped there and the run fails, saying to split it or play it faster. A sweep, a recording (--video) or a run given --timeout isn't held to it. Default 90.",
      ),
    pacing: z
      .object({
        drawnFps: z
          .number()
          .int()
          .positive()
          .max(1000)
          .default(20)
          .describe(
            'The --fixed-fps a drawn run of a recipe played alone steps at. Keep it under the frame rate the card draws the game at: stepped above it, game time runs slower than real time. Default 20.',
          ),
        headlessFps: z
          .number()
          .int()
          .positive()
          .max(1000)
          .default(60)
          .describe(
            'The --fixed-fps a headless run of a recipe played alone steps at, its physics rate as a rule. Default 60.',
          ),
        speedFlag: z
          .string()
          .optional()
          .describe(
            'The game option that plays every copy K times faster than real time (--speed K), its time scale and physics rate raised together. Given, a recipe the pipeline plays (not a sweep) with copies over a network must pass it in its args, or say realTime: true, else the manifest fails SCENARIO_INVALID. Default: none, and no such rule.',
          ),
      })
      .strict()
      .optional()
      .describe(
        "Play scenarios faster than real time. A recipe played alone, neither timed nor realTime, with no fixedFps of its own, steps its copy with Godot's --fixed-fps: drawnFps when it draws, headlessFps headless. Each frame then plays 1/fps s of game time however long it takes, so the game and its driver must keep time by the game's clock, not the wall clock. Default: none, every recipe at real time unless its own fixedFps steps it.",
      ),
    seedPattern: z
      .string()
      .optional()
      .describe(
        'A regular expression a copy logs with the seed it played, the number its first group, so a run whose options pin no seed shows it in its tally and a failure says how to replay it. Default: none, no seed shown.',
      ),
    seedFlag: z
      .string()
      .default('--seed')
      .describe(
        "The game option that pins the seed: scenario run passes its --seed N to the game as this option and N, after the recipe's own options. A run given --seed, or whose recipe passes this option, shows no seed. Default --seed.",
      ),
    outFlag: z
      .string()
      .default('--out')
      .describe(
        "The game option scenario run passes its shot folder as (--out DIR, or the default .tmp/scenarios/NAME/STAMP/), after the recipe's own options. Default --out.",
      ),
  })
  .strict()
  .optional()
