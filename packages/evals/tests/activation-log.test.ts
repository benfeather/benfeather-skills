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

  it('attributes a `for` loop over literal words to each skill it names', () => {
    const command = String.raw`for skill in researcher 'godot'; do cat "$HOME/.agents/skills/benfeather-skills:$skill/SKILL.md"; done`
    const skills = (text: string): string[] =>
      activationLog([{ tool: 'shell', text }], SKILLS).map(({ skill }) => skill)
    expect(skills(command)).toEqual(['benfeather-skills:researcher', 'benfeather-skills:godot'])
    expect(skills(JSON.stringify({ command }))).toEqual([
      'benfeather-skills:researcher',
      'benfeather-skills:godot',
    ])
  })

  it('attributes a brace expansion to each skill it names', () => {
    const log = activationLog(
      [
        {
          tool: 'shell',
          text: 'cat $HOME/.agents/skills/benfeather-skills:{researcher,godot}/SKILL.md',
        },
      ],
      SKILLS,
    )
    expect(log).toEqual([
      { skill: 'benfeather-skills:researcher', file: 'SKILL.md', tool: 'shell' },
      { skill: 'benfeather-skills:godot', file: 'SKILL.md', tool: 'shell' },
    ])
  })

  it('expands nested braces and a loop over a brace list', () => {
    const log = activationLog(
      [
        { tool: 'shell', text: 'cat ~/.agents/skills/{tdd,pr}/{SKILL,references/{a,b}}.md' },
        {
          tool: 'shell',
          text: 'for s in {scout,grilling}; do cat ~/.agents/skills/${s}/SKILL.md; done',
        },
      ],
      SKILLS,
    )
    expect(log.map(({ skill, file }) => `${skill}/${file}`)).toEqual([
      'tdd/SKILL.md',
      'tdd/references/a.md',
      'tdd/references/b.md',
      'pr/SKILL.md',
      'pr/references/a.md',
      'pr/references/b.md',
      'scout/SKILL.md',
      'grilling/SKILL.md',
    ])
  })

  it('gives a variable two loops share the values of both', () => {
    const text =
      'for s in tdd; do echo $s; done; for s in pr; do cat ~/.agents/skills/$s/SKILL.md; done'
    expect(activationLog([{ tool: 'shell', text }], SKILLS).map(({ skill }) => skill)).toEqual([
      'tdd',
      'pr',
    ])
  })

  it('leaves out a path it cannot resolve to concrete skills', () => {
    const log = activationLog(
      [
        { tool: 'shell', text: 'cat "$HOME/.agents/skills/$skill/SKILL.md"' },
        {
          tool: 'shell',
          text: 'for s in $(ls ~/.agents/skills) *; do cat ~/.agents/skills/$s/SKILL.md; done',
        },
        { tool: 'shell', text: 'cat ~/.agents/skills/{tdd/SKILL.md' },
        { tool: 'shell', text: 'cat ~/.agents/skills/tdd/{SKILL,*}.md' },
      ],
      SKILLS,
    )
    expect(log).toEqual([{ skill: 'tdd', file: 'SKILL.md', tool: 'shell' }])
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
