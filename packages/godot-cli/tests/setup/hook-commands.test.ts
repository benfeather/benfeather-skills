import { describe, expect, it } from 'vitest'

import { shellGuard } from '../../src/setup/hook-commands.ts'

describe('a bare engine call is refused, naming the dev tool to use', () => {
  it.each([
    ['godot --headless --quit', 'godot-dev'],
    ['blender -b x.blend', 'blender-dev'],
    ['cd game && godot --headless -s t.gd', 'godot-dev'],
    ['env DISPLAY=:0 godot', 'godot-dev'],
    ['timeout 60 godot4 --headless', 'godot-dev'],
    ['ls; godot --version', 'godot-dev'],
    ['echo start | godot --headless', 'godot-dev'],
    ['/nix/store/abc-godot-4.3/bin/godot --headless', 'godot-dev'],
    ['./Godot_v4.3-stable_linux.x86_64 -e', 'godot-dev'],
    ['GODOT_X=1 blender --background', 'blender-dev'],
    ['"godot" --headless', 'godot-dev'],
    ['x=$(godot --version)', 'godot-dev'],
    ['cat <<EOF\nhello\nEOF\ngodot', 'godot-dev'],
  ])('%s', (command, tool) => {
    const verdict = shellGuard(command)
    expect(verdict?.kind).toBe('block')
    expect(verdict?.reason).toContain(`\`${tool} `)
  })
})

describe('a command that only mentions an engine runs', () => {
  it.each([
    'godot-dev engine run t.gd',
    'blender-dev run script.py',
    'bun tools/godot-dev/src/cli.ts help',
    'rg godot .',
    'git commit -m "godot: fix the import"',
    "echo 'cd x && godot'",
    'cat godot/project.godot',
    './scripts/godot.sh',
    'ls ~/godot && cat game/blender/notes.md',
    'which godot',
    '# godot',
    'cat > notes.md <<EOF\ngodot --headless\nEOF',
    'git commit -F - <<-"MSG"\n\tgodot: tidy\n\tMSG',
    'make 2>&1 && echo godot',
    "python3 - << 'PY'\nimport os\ngodot = 1\nPY",
  ])('%s', (command) => {
    expect(shellGuard(command)).toBeNull()
  })
})

describe('a piped git commit draws a warning, not a refusal', () => {
  it.each(['git commit -m x | tee log', 'cd a && git -C b commit -qm "x" |& tail -5'])(
    '%s',
    (command) => {
      expect(shellGuard(command)?.kind).toBe('warn')
    },
  )

  it.each([
    'git commit -m x',
    'git commit -m x || echo failed',
    'git log | head',
    'echo "git commit | x"',
  ])('but %s does not', (command) => {
    expect(shellGuard(command)).toBeNull()
  })
})
