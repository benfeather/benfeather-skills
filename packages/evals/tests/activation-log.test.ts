import { describe, expect, it } from 'vitest'

import { activationLog } from '../src/activation-log.ts'

const HOME = '/sandbox/home'
const SKILLS = { home: HOME, skillsDir: '.agents/skills' }

describe('activationLog', () => {
  it('lists each skill file a call opened, by skill and path, in first-open order', () => {
    const log = activationLog(
      [
        { tool: 'Read', text: '{"file_path":"/sandbox/home/.agents/skills/tdd/SKILL.md"}' },
        {
          tool: 'Bash',
          text: "sed -n 1,40p '/sandbox/home/.agents/skills/tdd/references/tests.md'",
        },
        { tool: 'Read', text: '{"file_path":"/sandbox/home/.agents/skills/tdd/SKILL.md"}' },
        { tool: 'Read', text: '{"file_path":"/repo/src/index.ts"}' },
      ],
      SKILLS,
    )
    expect(log).toEqual([
      { skill: 'tdd', file: 'SKILL.md', tool: 'Read' },
      { skill: 'tdd', file: 'references/tests.md', tool: 'Bash' },
    ])
  })

  it('finds paths the agent wrote relative to HOME', () => {
    const log = activationLog(
      [
        {
          tool: 'shell',
          text: 'cat ~/.agents/skills/grilling/SKILL.md && cat "$HOME/.agents/skills/scout/SKILL.md"',
        },
        { tool: 'shell', text: 'cat ${HOME}/.agents/skills/pr/SKILL.md' },
      ],
      SKILLS,
    )
    expect(log.map(({ skill }) => skill)).toEqual(['grilling', 'scout', 'pr'])
  })

  it('ignores listings and globs, which open no file', () => {
    const log = activationLog(
      [
        { tool: 'Bash', text: 'ls /sandbox/home/.agents/skills/' },
        { tool: 'Glob', text: '{"pattern":"/sandbox/home/.agents/skills/tdd/references/*.md"}' },
        { tool: 'Bash', text: 'ls /sandbox/home/.agents/skills/tdd' },
      ],
      SKILLS,
    )
    expect(log).toEqual([])
  })

  it('is empty when nothing touched the skills', () => {
    expect(activationLog([], SKILLS)).toEqual([])
  })
})
