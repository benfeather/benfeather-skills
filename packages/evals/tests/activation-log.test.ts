import { describe, expect, it } from 'vitest'

import { activationLog, invokedSkills } from '../src/activation-log.ts'
import { claude } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'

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

  it('logs each skill the prompt invoked as its SKILL.md, opened first by the prompt', () => {
    const log = activationLog(
      [
        { tool: 'Read', text: '{"file_path":"/sandbox/home/.agents/skills/tdd/SKILL.md"}' },
        { tool: 'Read', text: '{"file_path":"/sandbox/home/.agents/skills/pr/SKILL.md"}' },
      ],
      SKILLS,
      ['tdd'],
    )
    expect(log).toEqual([
      { skill: 'tdd', file: 'SKILL.md', tool: 'prompt' },
      { skill: 'pr', file: 'SKILL.md', tool: 'Read' },
    ])
  })
})

describe('invokedSkills', () => {
  const skills = ['start', 'start-run', 'tdd']

  it('finds a Claude slash command only where it starts the prompt', () => {
    const invoked = (prompt: string): string[] => invokedSkills(prompt, claude.skillMention, skills)
    expect(invoked('/start Fix greet.sh.')).toEqual(['start'])
    expect(invoked('  /start-run\nFix greet.sh.')).toEqual(['start-run'])
    expect(invoked('/start')).toEqual(['start'])
    expect(invoked('Fix greet.sh, then /tdd it.')).toEqual([])
    expect(invoked('/started Fix greet.sh.')).toEqual([])
  })

  it('finds a Codex mention anywhere in the prompt, in the order it names them', () => {
    const invoked = (prompt: string): string[] => invokedSkills(prompt, codex.skillMention, skills)
    expect(invoked('$start Fix greet.sh.')).toEqual(['start'])
    expect(invoked('Use $tdd, then $start-run.')).toEqual(['tdd', 'start-run'])
    expect(invoked('$start-runner and a$tdd')).toEqual([])
  })

  it('finds nothing for a skill the condition doesn’t hold, or the other harness’s sigil', () => {
    expect(invokedSkills('/grilling Fix greet.sh.', claude.skillMention, skills)).toEqual([])
    expect(invokedSkills('$grilling Fix greet.sh.', codex.skillMention, skills)).toEqual([])
    expect(invokedSkills('$start Fix greet.sh.', claude.skillMention, skills)).toEqual([])
    expect(invokedSkills('/start Fix greet.sh.', codex.skillMention, skills)).toEqual([])
  })
})
