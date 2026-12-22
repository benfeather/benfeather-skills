// An extension's clash with a built-in operation is refused though the command loads another.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { main } from '../src/cli.ts'
import { useFixtures } from './support/fixtures.ts'

const project = useFixtures()
const home = process.cwd()

afterEach(() => {
  process.chdir(home)
})

it("an extension can't take the name of a built-in operation the command didn't load", async () => {
  const f = project()
  const extension = `import { define, z } from 'godot-cli'
define({ name: 'job prune', description: 'Mine.', schema: z.object({}), handler: () => null })
`
  writeFileSync(join(f.ws.root, 'mine.ts'), extension)
  writeFileSync(
    join(f.ws.root, 'godot-cli.json'),
    JSON.stringify({ version: 1, extensions: ['mine.ts'] }),
  )
  process.chdir(f.ws.root)
  await expect(main(['outline', '--help'])).rejects.toThrow('Duplicate operation job prune')
})
