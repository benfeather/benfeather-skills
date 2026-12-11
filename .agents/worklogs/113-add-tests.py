import pathlib
p = pathlib.Path('packages/evals/tests/activation-log.test.ts')
s = p.read_text()
anchor = "  it('is empty when nothing touched the skills', () => {"
new = r"""  it('attributes a `for` loop over literal words to each skill it names', () => {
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
      [{ tool: 'shell', text: 'cat $HOME/.agents/skills/benfeather-skills:{researcher,godot}/SKILL.md' }],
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
        { tool: 'shell', text: 'for s in {scout,grilling}; do cat ~/.agents/skills/${s}/SKILL.md; done' },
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

"""
assert anchor in s
p.write_text(s.replace(anchor, new + anchor, 1))
