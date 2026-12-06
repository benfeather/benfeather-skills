import { describe, expect, it } from 'vitest'

import { harnessNames } from '../../src/rules/harness-names.ts'
import { modelNames } from '../../src/rules/model-names.ts'
import { loadFixture, skillOf } from '../fixtures.ts'

describe('harnessNames', () => {
  it('flags each built-in tool and agent-definition path', async () => {
    const findings = harnessNames(await loadFixture('harness-names', 'harness-bound'))
    expect(findings.map((finding) => finding.subject)).toEqual(
      expect.arrayContaining([
        'AskUserQuestion',
        'TodoWrite',
        'Agent tool',
        'run_in_background',
        '.claude/agents',
      ]),
    )
  })

  it('leaves tool names used as plain words alone', () => {
    const skill = skillOf({
      'SKILL.md': 'Read the file, then edit it, and agents write a task list.',
    })
    expect(harnessNames(skill)).toEqual([])
  })
})

describe('modelNames', () => {
  it('flags model ids and capitalised family names, with their line', async () => {
    const findings = modelNames(await loadFixture('model-names', 'model-bound'))
    expect(findings.map((finding) => finding.subject)).toEqual([
      'claude-haiku-5-5',
      'gpt-6-luna',
      'Opus',
    ])
    expect(findings[0]?.where).toMatch(/^SKILL\.md:\d+$/u)
  })

  it('leaves the plugin folder and lowercase words alone', () => {
    const skill = skillOf({
      'SKILL.md': 'Edit .claude-plugin/plugin.json; a magnum opus on the sol.',
    })
    expect(modelNames(skill)).toEqual([])
  })
})
