import re,sys
p='tests/setup/hooks-install.test.ts'
s=open(p).read()
start=s.index("it('our hook runs the staged gate of the godot-cli on PATH")
end=s.index("it('upgrades a checkout")
new='''/**
 * A checkout as git runs a hook in: our hook as both hooks, at the checkout's root, with a fake
 * godot-cli that echoes where it ran from.
 */
function hookCheckout(text: string) {
  const dir = mkdtempSync(join(tmpdir(), 'hook-'))
  const fake = (bin: string, label: string) => {
    mkdirSync(join(dir, bin), { recursive: true })
    const path = join(dir, bin, 'godot-cli')
    writeFileSync(path, `#!/bin/sh\\necho "${label} merge=$GODOT_CLI_CONCLUDING_MERGE $*"\\n`)
    chmodSync(path, 0o755)
  }
  writeFileSync(join(dir, 'pre-commit'), text)
  writeFileSync(join(dir, 'pre-merge-commit'), text)
  const ran = (name: string, path: string) =>
    Bun.spawnSync(['/bin/sh', name], { cwd: dir, env: { PATH: path }, stdout: 'pipe', stderr: 'pipe' })
  return {
    dir,
    local: () => fake('node_modules/.bin', 'local'),
    onPath: () => fake('bin', 'path'),
    ran,
    out: (name: string, path: string) => ran(name, path).stdout.toString().trim(),
    close: () => rmSync(dir, { recursive: true, force: true }),
  }
}

function ourHook() {
  const { root, hook } = hooksRepo()
  install(root)
  return readFileSync(hook, 'utf8')
}

it("our hook runs the checkout's own godot-cli with no PATH, before one on PATH", () => {
  const checkout = hookCheckout(ourHook())
  checkout.local()
  checkout.onPath()
  expect(checkout.out('pre-commit', '')).toBe('local merge= verify --quiet --staged')
  expect(checkout.out('pre-merge-commit', '')).toBe('local merge=1 verify --quiet --staged')
  expect(checkout.out('pre-commit', join(checkout.dir, 'bin'))).toMatch(/^local /u)
  checkout.close()
})

it('without a local install our hook runs the godot-cli on PATH, and fails the commit without one', () => {
  const checkout = hookCheckout(ourHook())
  checkout.onPath()
  expect(checkout.out('pre-commit', join(checkout.dir, 'bin'))).toBe(
    'path merge= verify --quiet --staged',
  )
  const missing = checkout.ran('pre-commit', '/nonexistent')
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr.toString()).toContain('node_modules/.bin/godot-cli')
  checkout.close()
})

it("replaces godot-dev's hook, its predecessor", () => {
  const { root, hook, mergeHook } = hooksRepo()
  writeFileSync(hook, '#!/bin/sh\\n# Installed by godot-dev hooks install.\\nexec godot-dev verify\\n')
  expect(install(root).data).toMatchObject({
    preCommit: { installed: true },
    preMergeCommit: { installed: true },
  })
  expect(readFileSync(hook, 'utf8')).toBe(readFileSync(mergeHook, 'utf8'))
  expect(readFileSync(hook, 'utf8')).not.toContain('godot-dev')
})

'''
s=s[:start]+new+s[end:]
open(p,'w').write(s)
