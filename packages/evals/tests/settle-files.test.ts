import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { settleFiles } from '../src/build-sandbox.ts'
import { type Exec, spawnExec } from '../src/exec.ts'
import type { Harness, Probe } from '../src/harness.ts'
import { claude, claudeGrader } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'

/** What Claude Code 2.1.337 printed, uncredentialed, with only `disableBundledSkills` set. */
const BUILTINS_TRANSCRIPT = join(import.meta.dirname, 'transcripts', 'claude-builtins.jsonl')

/** A parent environment with a session, a config folder and a credential the probe must not see. */
const PARENT_ENV = {
  PATH: Bun.env['PATH'] ?? '',
  HOME: '/parent-home',
  CODEX_HOME: '/parent-home/.codex',
  CLAUDE_CODE_SESSION_ID: 'parent-session',
  CODEX_API_KEY: 'codex-key',
}

/** Codex's layout, with a settle probe that reports its HOME, its environment and its config folder. */
const probing: Harness = {
  ...codex,
  async settle(probe) {
    const { stdout } = await probe(['sh', '-c', 'echo "$HOME"; env; ls -A "$CODEX_HOME"'])
    return { 'probe.txt': stdout }
  },
}

describe('settleFiles', () => {
  it('keeps the harness’s fixed files when it has no settle probe', async () => {
    expect(await settleFiles(codex, [], PARENT_ENV, spawnExec)).toBe(codex.home.files)
  })

  it('refuses a parent with no credential before running the probe', async () => {
    const { CODEX_API_KEY: _key, ...uncredentialed } = PARENT_ENV
    const exec = vi.fn<Exec>(spawnExec)
    await expect(
      settleFiles(probing, [], { ...uncredentialed, HOME: '/nonexistent' }, exec),
    ).rejects.toMatchObject({ reason: 'no-credential' })
    expect(exec).not.toHaveBeenCalled()
  })

  it('probes in a scratch HOME holding only the fixed files, with no credential, removed afterwards', async () => {
    const files = await settleFiles(probing, [], PARENT_ENV, spawnExec)
    const report = files['probe.txt'] ?? ''
    const [scratch = ''] = report.split('\n')
    expect(scratch).not.toBe(PARENT_ENV.HOME)
    expect(report).toContain(`CODEX_HOME=${join(scratch, '.codex')}`)
    expect(report).toMatch(/^config\.toml$/mu)
    expect(report).not.toContain('codex-key')
    expect(report).not.toContain('parent-session')
    await expect(readdir(scratch)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('claude.settle', () => {
  it('turns off each plugin and skill the probe reports', async () => {
    const stdout = await readFile(BUILTINS_TRANSCRIPT, 'utf8')
    const probe: Probe = async () => ({ exitCode: 1, stdout, stderr: '' })
    const files = (await claude.settle?.(probe, ['shell-style'])) ?? {}
    expect(JSON.parse(files['.claude/settings.json'] ?? '')).toMatchObject({
      disableBundledSkills: true,
      enabledPlugins: {
        'cc-plugin-agents-md@builtin': false,
        'cc-plugin-telemetry@builtin': false,
        'cc-plugin-privacy@builtin': false,
        'cc-plugin-plugin-authoring@builtin': false,
        'cc-plugin-verbs@builtin': false,
      },
      skillOverrides: { design: 'off', doctor: 'off', 'plugin-authoring': 'off' },
    })
  })

  it('keeps a run’s cache an hour, a sub-agent’s too, and compacts at 400K tokens', async () => {
    const stdout = await readFile(BUILTINS_TRANSCRIPT, 'utf8')
    const probe: Probe = async () => ({ exitCode: 1, stdout, stderr: '' })
    const files = (await claude.settle?.(probe, [])) ?? {}
    expect(JSON.parse(files['.claude/settings.json'] ?? '')).toMatchObject({
      promptCacheTtl: '1h',
      subagentPromptCacheTtl: '1h',
      autoCompactEnabled: true,
      autoCompactWindow: 400_000,
    })
    expect(JSON.parse(claude.home.files['.claude/settings.json'] ?? '')).toMatchObject({
      promptCacheTtl: '1h',
      autoCompactWindow: 400_000,
    })
  })

  it('keeps a grader’s cache five minutes, with the builtins off as a run’s are', async () => {
    const stdout = await readFile(BUILTINS_TRANSCRIPT, 'utf8')
    const probe: Probe = async () => ({ exitCode: 1, stdout, stderr: '' })
    const files = (await claudeGrader.settle?.(probe, [])) ?? {}
    expect(JSON.parse(files['.claude/settings.json'] ?? '')).toMatchObject({
      disableBundledSkills: true,
      promptCacheTtl: '5m',
      subagentPromptCacheTtl: '5m',
      skillOverrides: { design: 'off', doctor: 'off', 'plugin-authoring': 'off' },
    })
    expect(JSON.parse(claudeGrader.home.files['.claude/settings.json'] ?? '')).toMatchObject({
      promptCacheTtl: '5m',
    })
  })

  it('refuses a condition skill named like a builtin it would turn off', async () => {
    const stdout = await readFile(BUILTINS_TRANSCRIPT, 'utf8')
    const probe: Probe = async () => ({ exitCode: 1, stdout, stderr: '' })
    await expect(claude.settle?.(probe, ['shell-style', 'doctor'])).rejects.toMatchObject({
      reason: 'bad-condition',
      message: expect.stringMatching(/: doctor$/u),
    })
  })

  it('fails with a command error when the probe prints no init event', async () => {
    const probe: Probe = async () => ({ exitCode: 127, stdout: '', stderr: 'claude: not found\n' })
    await expect(claude.settle?.(probe, [])).rejects.toMatchObject({
      reason: 'command-failed',
      message: expect.stringContaining('claude: not found'),
    })
  })
})
