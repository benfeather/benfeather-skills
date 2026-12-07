import { z } from 'zod'

import { EvalsError } from '../evals-error.ts'
import type { ExecResult } from '../exec.ts'
import type { SkillsListing } from '../harness.ts'

/** The id of the `skills/list` request, which its reply carries. */
const LIST_ID = 2

const REQUESTS = [
  {
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'skill-evals', title: null, version: '0' }, capabilities: null },
  },
  { method: 'initialized' },
  { id: LIST_ID, method: 'skills/list', params: {} },
]

/**
 * Sends the requests (`$1`) to `codex app-server` and prints the `skills/list` reply. The server
 * drops unanswered requests when its stdin closes, so a FIFO holds stdin open until `sed` has
 * read the reply; closing it then lets the server exit. No reply exits 1, keeping the server's stderr.
 */
const SCRIPT = `set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkfifo "$dir/in"
reply=$(codex app-server <"$dir/in" | {
  printf '%s\\n' "$1" >&3
  sed -n '/^{"id":${LIST_ID},/{p;q;}'
} 3>"$dir/in")
[ -n "$reply" ] || exit 1
printf '%s\\n' "$reply"
`

const REPLY = z.union([
  z.object({
    result: z.object({
      data: z.array(
        z.object({ skills: z.array(z.object({ name: z.string(), enabled: z.boolean() })) }),
      ),
    }),
  }),
  z.object({ error: z.object({ message: z.string() }) }),
])

/**
 * Reads the enabled skills from Codex's `skills/list` reply.
 *
 * @param result - The listing's result; its stdout is the reply, one JSON line.
 * @returns The names of the skills Codex loads and has enabled, in the order listed.
 * @throws EvalsError `command-failed` when the listing failed, or its reply is missing or an error.
 */
function parseCodexSkills(result: ExecResult): readonly string[] {
  const { exitCode, stdout, stderr } = result
  if (exitCode !== 0) {
    throw new EvalsError('command-failed', `codex skills/list exited ${exitCode}: ${stderr.trim()}`)
  }
  let reply: z.infer<typeof REPLY>
  try {
    reply = REPLY.parse(JSON.parse(stdout))
  } catch (error) {
    throw new EvalsError(
      'command-failed',
      `codex app-server sent no skills/list reply: ${stdout}`,
      {
        cause: error,
      },
    )
  }
  if ('error' in reply) {
    throw new EvalsError('command-failed', `codex skills/list failed: ${reply.error.message}`)
  }
  return reply.result.data.flatMap((entry) =>
    entry.skills.filter((skill) => skill.enabled).map((skill) => skill.name),
  )
}

/** The skills Codex loads for the folder it is run in, asked of its app server without a model call. */
export const codexSkillsListing: SkillsListing = {
  command: [
    'sh',
    '-c',
    SCRIPT,
    'sh',
    REQUESTS.map((request) => JSON.stringify(request)).join('\n'),
  ],
  parse: parseCodexSkills,
}
