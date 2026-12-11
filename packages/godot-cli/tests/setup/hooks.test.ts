import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import {
  bridgeCommand,
  commandDirectory,
  formatterCommand,
  gitCommand,
} from '../../src/setup/hook-commands.ts'
import { hook } from '../../src/setup/hooks.ts'
import { cliPath, fixture, packageRoot, withProcfs } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function runHook(kind: string, input: unknown, cwd: string) {
  const proc = Bun.spawnSync(['bun', cliPath, 'hook', kind], {
    cwd,
    env: ownEnv(),
    stdin: Buffer.from(JSON.stringify(input)),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString() }
}

it('hooks fail open outside any checkout, so they never block the tool call', () => {
  const outside = mkdtempSync(join(tmpdir(), 'hook-outside-'))
  cleanup.push(() => {
    rmSync(outside, { recursive: true, force: true })
  })
  for (const kind of ['guard', 'format', 'bash-before', 'bash-after']) {
    const result = runHook(
      kind,
      {
        cwd: outside,
        tool_use_id: 't',
        tool_input: { file_path: join(outside, 'a.md'), command: 'ls' },
      },
      outside,
    )
    expect(result).toEqual({ exitCode: 0, stdout: '' })
  }
})

it('hooks fail open when a project extension cannot load', () => {
  const f = fixture({ 'extension.ts': 'this is not TypeScript (' })
  cleanup.push(f.close)
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', extensions: ['extension.ts'] }),
  )
  const result = runHook(
    'guard',
    { cwd: f.ws.root, tool_input: { file_path: join(f.ws.root, 'a.gd') } },
    f.ws.root,
  )
  expect(result.exitCode).toBe(0)
})

it('editor-bridge and refresh commands are recognised with global flags and either entry', () => {
  expect(bridgeCommand.test('godot-cli mcp call --input .tmp/calls.json')).toBe(true)
  expect(bridgeCommand.test('godot-cli --json mcp script-write a.gd res://a.gd')).toBe(true)
  expect(bridgeCommand.test('"$CLAUDE_PROJECT_DIR/godot-cli" merge --as 7 agent')).toBe(true)
  expect(bridgeCommand.test('godot-cli --project /x editor refresh game/a.gd')).toBe(true)
  expect(bridgeCommand.test('bun godot-cli merge agent')).toBe(true)
  expect(bridgeCommand.test('godot-cli check scripts merge.gd')).toBe(false)
  expect(bridgeCommand.test('godot-cli editor restart')).toBe(false)
  expect(bridgeCommand.test('echo tools/dev; mcp call')).toBe(false)
  expect(gitCommand.test('git stash pop')).toBe(true)
  expect(formatterCommand.test('godot-cli check scripts --changed')).toBe(true)
  expect(formatterCommand.test('gdscript-formatter game/a.gd')).toBe(true)
  expect(gitCommand.test('sed -i s/a/b/ game/a.gd')).toBe(false)
  expect(formatterCommand.test('sed -i s/a/b/ game/a.gd')).toBe(false)
})

it('bash-before refuses a bare engine call and passes a piped commit on with a note', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const before = (command: string) =>
    hook('bash-before', { cwd: f.ws.root, tool_use_id: 't', tool_input: { command } })
  expect(await before('cd game && godot --headless')).toMatchObject({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
  })
  const note = z
    .looseObject({ hookSpecificOutput: z.record(z.string(), z.unknown()) })
    .parse(await before('git commit -m x | tee log'))
  expect(note.hookSpecificOutput).not.toHaveProperty('permissionDecision')
  expect(note.hookSpecificOutput['additionalContext']).toContain('git commit')
  expect(await before('godot-cli engine run t.gd')).toBeNull()
})

// ---- The Bash write guard beside an open editor (master's guard_bash_writes_test.sh) ----

/**
 * Opens a stand-in editor on a checkout until the test ends.
 * @param root - The root folder.
 */
function openEditor(root: string): void {
  // Bash named godot, with an editor's command line. Its output goes nowhere and it leads a group
  // of its own, so its sleep neither holds the test's pipes nor outlives it.
  const editor = Bun.spawn({
    cmd: ['bash', '-c', 'sleep 600; :', 'x', '--editor', '--path', root],
    argv0: 'godot',
    stdio: ['ignore', 'ignore', 'ignore'],
    detached: true,
  })
  cleanup.push(() => {
    process.kill(-editor.pid, 'SIGKILL')
  })
}

/** A repository with an editor open on it, or with sides on a worktree of it only. */
function editorRepo(): string
function editorRepo(sides: true): { main: string; worktree: string }
function editorRepo(sides = false) {
  const f = fixture({ 'game/a.gd': 'extends Node\n' })
  cleanup.push(f.close)
  const worktree = join(f.ws.root, '.tmp/wt')
  if (sides) git(f.ws.root, ['worktree', 'add', '-q', '-b', 'side', worktree])
  openEditor(sides ? worktree : f.ws.root)
  return sides ? { main: f.ws.root, worktree } : f.ws.root
}

/** A bash hook's reply: a decision and its reason, or none. */
const bashReply = z
  .object({ decision: z.string().optional(), reason: z.string().optional() })
  .nullable()

async function bashHook(root: string, half: 'bash-before' | 'bash-after', command: string) {
  const input = { cwd: root, tool_use_id: 'toolu_1', tool_input: { command } }
  return bashReply.parse(await hook(half, input))
}

let edits = 0
/**
 * The after half's answer when the command changes game/a.gd between the halves.
 * @param root - The root folder.
 * @param command - The command.
 * @param between - The between.
 * @returns The after half's answer when the command changes game/a.gd between the halves.
 */
async function around(root: string, command: string, between = () => {}) {
  await bashHook(root, 'bash-before', command)
  writeFileSync(join(root, 'game/a.gd'), `extends Node2D\n# Edit ${++edits}\n`)
  // A write in the stamp's own millisecond isn't newer than it; a real command takes longer.
  const later = new Date(Date.now() + 2000)
  utimesSync(join(root, 'game/a.gd'), later, later)
  between()
  return bashHook(root, 'bash-after', command)
}

withProcfs('a plain write beside the editor says to undo it', async () => {
  const answer = await around(editorRepo(), 'python3 .tmp/edit.py')
  expect(answer?.decision).toBe('block')
  expect(answer?.reason).toContain('game/a.gd')
  expect(answer?.reason).toContain('undo the change')
})

withProcfs('a git merge says only to refresh, through editor refresh', async () => {
  const answer = await around(editorRepo(), 'git merge --ff-only worktree-agent-x')
  expect(answer?.reason).toContain('Git wrote them, so keep them')
  expect(answer?.reason).toContain('godot-cli editor refresh game/a.gd')
  expect(answer?.reason).not.toContain('undo')
})

withProcfs('a git pull after cd says only to refresh', async () => {
  expect((await around(editorRepo(), 'cd /x && git pull --rebase'))?.reason).toContain(
    'Git wrote them',
  )
})

withProcfs('a formatter says only to refresh', async () => {
  const answer = await around(editorRepo(), 'godot-cli check scripts game/a.gd')
  expect(answer?.reason).toContain('A formatter wrote them')
  expect(answer?.reason).toContain('godot-cli editor refresh')
})

withProcfs('a git log is not a git write', async () => {
  expect((await around(editorRepo(), 'git log -1 && python3 x.py'))?.reason).toContain(
    'undo the change',
  )
})

it('a bridge call passes', async () => {
  expect(
    await around(editorRepo(), 'godot-cli mcp script-write .tmp/a.gd res://game/a.gd'),
  ).toBeNull()
})

withProcfs('a script that called the bridge itself passes, by the bridge stamp', async () => {
  const root = editorRepo()
  const stamp = join(root, '.tmp/godot-cli/hooks/editor-write')
  const answer = await around(root, 'bash .tmp/push.sh', () => {
    writeFileSync(stamp, '{}')
    const later = new Date(Date.now() + 2000)
    utimesSync(stamp, later, later)
  })
  expect(answer).toBeNull()
})

withProcfs('a bridge stamp older than the command does not pass', async () => {
  const root = editorRepo()
  const stamp = join(root, '.tmp/godot-cli/hooks/editor-write')
  mkdirSync(join(root, '.tmp/godot-cli/hooks'), { recursive: true })
  writeFileSync(stamp, '{}')
  const earlier = new Date(Date.now() - 60_000)
  utimesSync(stamp, earlier, earlier)
  expect((await around(root, 'bash .tmp/edit.sh'))?.reason).toContain('undo the change')
})

it('merge and editor refresh pass, since they refresh the editor themselves', async () => {
  expect(await around(editorRepo(), 'godot-cli merge worktree-agent-x')).toBeNull()
  expect(await around(editorRepo(), 'godot-cli editor refresh --since HEAD~1')).toBeNull()
})

it('an unchanged tree passes', async () => {
  const root = editorRepo()
  await bashHook(root, 'bash-before', 'ls')
  expect(await bashHook(root, 'bash-after', 'ls')).toBeNull()
})

it('a shell command without a tool use id, or with no before half, passes', async () => {
  const root = editorRepo()
  expect(await hook('bash-before', { cwd: root, tool_use_id: '', tool_input: {} })).toBeNull()
  expect(await bashHook(root, 'bash-after', 'python3 .tmp/edit.py')).toBeNull()
})

withProcfs(
  'a command run in another checkout, by a leading cd or git -C, is not blamed for this one',
  async () => {
    const root = editorRepo()
    const other = fixture({ 'game/b.gd': 'extends Node\n' })
    cleanup.push(other.close)
    const worktree = other.ws.root
    expect(await around(root, `cd ${worktree} && git commit -qm "A change"`)).toBeNull()
    expect(await around(root, `cd '${worktree}/game'; bash .tmp/edit.sh`)).toBeNull()
    expect(
      await around(root, `git -C ${worktree} add game && git -C ${worktree} commit -qm x`),
    ).toBeNull()
    // A command that also runs here, or names this checkout, is still checked here.
    expect(
      (await around(root, `git -C ${worktree} add game && python3 .tmp/edit.py`))?.decision,
    ).toBe('block')
    expect((await around(root, `cd ${root}/game && python3 edit.py`))?.decision).toBe('block')
    expect((await around(root, `ls ${worktree} && python3 .tmp/edit.py`))?.decision).toBe('block')
  },
)

it('the command directory falls back to the session for what is not a plain cd or git -C', () => {
  const here = packageRoot
  expect(commandDirectory('cd /no/such/folder && make', here)).toBe(here)
  expect(commandDirectory('cd $ROOT && make', here)).toBe(here)
  expect(commandDirectory('make && cd /', here)).toBe(here)
  expect(commandDirectory('cd src && ls', here)).toBe(join(here, 'src'))
  expect(commandDirectory('cd "src" ; ls', here)).toBe(join(here, 'src'))
  expect(commandDirectory('git -C src status', here)).toBe(join(here, 'src'))
  expect(commandDirectory('git -C src add a && git -C docs commit', here)).toBe(here)
})

it('without an open editor nothing is flagged', async () => {
  const f = fixture({ 'game/a.gd': 'extends Node\n' })
  cleanup.push(f.close)
  expect(await around(f.ws.root, 'python3 .tmp/edit.py')).toBeNull()
})

withProcfs(
  'the write guard refuses an editor-owned script beside an open editor, and only that',
  async () => {
    const root = editorRepo()
    const guard = async (path: string) =>
      JSON.stringify(
        await hook('guard', { cwd: root, tool_input: { file_path: join(root, path) } }),
      )
    expect(await guard('game/a.gd')).toContain('"permissionDecision":"deny"')
    expect(await guard('tests/a_test.gd')).toBe('null')
    expect(await guard('docs/a.md')).toBe('null')
    expect(await hook('guard', { cwd: root, tool_input: { file_path: '' } })).toBeNull()
  },
)

withProcfs(
  "a worktree's open editor owns that worktree's sources, and only that worktree's",
  async () => {
    const { main, worktree } = editorRepo(true)
    const guard = async (root: string, path: string) =>
      JSON.stringify(
        await hook('guard', { cwd: root, tool_input: { file_path: join(root, path) } }),
      )
    expect(await guard(worktree, 'game/a.gd')).toContain('"permissionDecision":"deny"')
    expect(await guard(worktree, 'game/a.tscn')).toContain('"permissionDecision":"deny"')
    // The main checkout has no editor of its own open.
    expect(await guard(main, 'game/a.gd')).toBe('null')
    const answer = await around(worktree, 'python3 .tmp/edit.py')
    expect(answer?.decision).toBe('block')
    expect(answer?.reason).toContain('game/a.gd')
    expect(await around(worktree, 'godot-cli mcp call --input .tmp/calls.json')).toBeNull()
  },
)

it('the format hook sorts and formats a written JSON file, and skips what it does not format', async () => {
  const f = fixture({ 'a.json': '{"b": 1,   "a": 2}', 'game/a.gd': 'extends Node\n' })
  cleanup.push(f.close)
  const format = (path: string) =>
    hook('format', { cwd: f.ws.root, tool_input: { file_path: path } })
  expect(await format(join(f.ws.root, 'a.json'))).toBeNull()
  expect(readFileSync(join(f.ws.root, 'a.json'), 'utf8')).toBe('{\n  "a": 2,\n  "b": 1\n}\n')
  await format('game/a.gd')
  await format('missing.md')
  expect(readFileSync(join(f.ws.root, 'game/a.gd'), 'utf8')).toBe('extends Node\n')
})

it('the format hook leaves a file holding conflict markers or unmerged in git, and says so', async () => {
  const marked = '# A\n\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> topic\n'
  const f = fixture({ 'a.md': marked, 'b.md': '# B\n' })
  cleanup.push(f.close)
  git(f.ws.root, ['checkout', '-qb', 'topic'])
  f.write('b.md', '# B\n\ntheirs   *x*\n')
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Theirs'])
  git(f.ws.root, ['checkout', '-q', '-'])
  f.write('b.md', '# B\n\nours\n')
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Ours'])
  Bun.spawnSync(['git', 'merge', '-q', 'topic'], { cwd: f.ws.root, stdout: 'ignore' })
  // Resolved by hand but not yet added: git still lists it as unmerged.
  f.write('b.md', '# B\n\ntheirs   *x*\n')
  for (const [path, text] of [
    ['a.md', marked],
    ['b.md', '# B\n\ntheirs   *x*\n'],
  ] as const) {
    const answer = JSON.stringify(
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      await hook('format', { cwd: f.ws.root, tool_input: { file_path: path } }),
    )
    expect(answer).toContain(`Left ${path} unformatted`)
    expect(readFileSync(join(f.ws.root, path), 'utf8')).toBe(text)
  }
})

it('the format hook formats a written Markdown file in place', async () => {
  const f = fixture({ 'notes.md': '# Notes\n\n\n\n* one\n' })
  cleanup.push(f.close)
  await hook('format', { cwd: f.ws.root, tool_input: { file_path: 'notes.md' } })
  expect(readFileSync(join(f.ws.root, 'notes.md'), 'utf8')).toBe('# Notes\n\n- one\n')
})

it('the hook operation runs the hook its kind names on the input given', async () => {
  const f = fixture({})
  cleanup.push(f.close)
  const guarded = await execute(
    'hook',
    { kind: 'guard', input: { tool_input: { file_path: '' } } },
    f.ws.root,
  )
  expect(guarded).toMatchObject({ ok: true, data: null })
})

withProcfs(
  'a shell command whose after half carries no command is read as one with none',
  async () => {
    const root = editorRepo()
    await bashHook(root, 'bash-before', 'python3 x.py')
    writeFileSync(join(root, 'game/a.gd'), 'extends Node2D\n# Edit by a bare after half\n')
    const later = new Date(Date.now() + 2000)
    utimesSync(join(root, 'game/a.gd'), later, later)
    const answer = await hook('bash-after', { cwd: root, tool_use_id: 'toolu_1' })
    expect(answer).toMatchObject({ decision: 'block' })
  },
)
