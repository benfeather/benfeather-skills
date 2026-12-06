import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { SKILL_MD } from './skill.ts'
import { stripHarnessFields } from './strip-harness-fields.ts'

/**
 * Runs `use` on the skill folder as the spec sees it: the folder itself, or, when its `SKILL.md`
 * has harness fields, a same-named temporary copy of that file without them, removed afterwards.
 * `skills-ref` reads only `SKILL.md` and the folder's name, so the copy needs nothing else.
 *
 * @param skillDir - Path to the skill folder.
 * @param use - Receives the folder to validate.
 * @returns What `use` returns.
 */
export async function withSpecView<T>(
  skillDir: string,
  use: (dir: string) => Promise<T>,
): Promise<T> {
  const file = Bun.file(join(skillDir, SKILL_MD))
  const text = (await file.exists()) ? await file.text() : ''
  const stripped = stripHarnessFields(text)
  if (stripped === text) return use(skillDir)
  const root = await mkdtemp(join(tmpdir(), 'skill-lint-'))
  try {
    const dir = join(root, basename(skillDir))
    await mkdir(dir)
    await Bun.write(join(dir, SKILL_MD), stripped)
    return await use(dir)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
