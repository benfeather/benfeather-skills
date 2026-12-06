import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'

import { applyRatchet } from './apply-ratchet.ts'
import type { Exec } from './exec.ts'
import { formatReport } from './format-report.ts'
import { lintSkills } from './lint-skills.ts'
import { parseRatchet } from './parse-ratchet.ts'
import { SkillLintError } from './skill-lint-error.ts'
import { toRatchet } from './to-ratchet.ts'

const USAGE = `Usage: skill-lint [--skills <dir>] [--ratchet <file>] [--write-ratchet]

Checks each skill folder with skills-ref validate and the house rules, then
holds the findings to the ratchet allowlist. --write-ratchet records the
current findings as the allowlist instead (a baseline; review its diff).`

const exec: Exec = async (command) => {
  const child = Bun.spawn([...command], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { exitCode, output: stdout + stderr }
}

/**
 * Reads a file's text, or nothing if it does not exist.
 *
 * @param path - The file.
 * @returns Its text, or an empty string.
 */
async function readIfPresent(path: string): Promise<string> {
  const file = Bun.file(path)
  return (await file.exists()) ? file.text() : ''
}

const { values } = parseArgs({
  options: {
    skills: { type: 'string', default: join(import.meta.dir, '../../../skills') },
    ratchet: { type: 'string', default: join(import.meta.dir, '../ratchet.json') },
    'write-ratchet': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
})

try {
  if (values.help) {
    console.log(USAGE)
  } else {
    const { skills, findings } = await lintSkills(values.skills, exec)
    if (values['write-ratchet']) {
      await Bun.write(values.ratchet, `${JSON.stringify(toRatchet(findings), undefined, 2)}\n`)
      console.log(
        `Recorded ${findings.length} findings in ${relative(process.cwd(), values.ratchet)}; run bun run fmt:fix.`,
      )
    } else {
      const ratchetPath = relative(process.cwd(), values.ratchet)
      const verdict = applyRatchet(findings, parseRatchet(await readIfPresent(values.ratchet)))
      console.log(formatReport({ skills, findings, verdict, ratchetPath }).join('\n'))
      process.exitCode = verdict.unexpected.length + verdict.stale.length > 0 ? 1 : 0
    }
  }
} catch (error) {
  if (!(error instanceof SkillLintError)) throw error
  console.error(`skill-lint could not run (${error.reason}): ${error.message}`, error.cause ?? '')
  process.exitCode = 2
}
