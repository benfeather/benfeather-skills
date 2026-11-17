// The cases of master's tests/tools/asset_sources_test.sh, one test each, against assets audit.
import '../src/operations/index.ts'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import { auditAssets } from '../src/operations/asset-audit.ts'
import { useFixtures } from './fixtures.ts'

const setup = useFixtures()

const kitAndGrowls = JSON.stringify({
  Someone: {
    items: {
      'Growls': {
        files: ['res://entities/monsters/skitter/growl.ogg'],
        generated: '2026-10-09',
        licence: "the tool's terms give us the output",
        origin: 'generated',
        tool: 'ElevenLabs Sound Effects v2',
      },
      'Some Kit': {
        files: ['res://common/kits/some_kit/'],
        licence: 'CC0 1.0',
        origin: 'third-party',
        source: 'https://example.com/some-kit',
      },
    },
  },
})
const kit = {
  'assets/credits/credits.json': kitAndGrowls,
  'entities/monsters/skitter/growl.ogg': 'fixture',
  'common/kits/some_kit/crate.glb': 'fixture',
}
test('generated lists each generated asset with its tool, or nothing', () => {
  const f = setup(kit)
  expect(auditAssets(f.ws, true).generated).toEqual([
    { path: 'entities/monsters/skitter/growl.ogg', tool: 'ElevenLabs Sound Effects v2' },
  ])
  rmSync(join(f.ws.root, 'entities/monsters/skitter/growl.ogg'))
  expect(auditAssets(f.ws, true).generated).toEqual([])
})
test('a missing or unreadable credits file fails the audit', () => {
  const f = setup({ 'common/kits/some_kit/crate.glb': 'fixture' })
  expect(() => auditAssets(f.ws)).toThrow('assets/credits/credits.json: missing')
  f.write('assets/credits/credits.json', '{"Someone": \n')
  expect(() => auditAssets(f.ws)).toThrow('assets/credits/credits.json: not valid JSON')
})
test('an item covering every asset passes; scripts, scenes and resources are no assets', () => {
  const f = setup({
    ...kit,
    'common/kits/some_kit/Textures/colormap.png': 'fixture',
    'common/kits/some_kit/Textures/m.tres': '',
    'entities/monsters/skitter/skitter.gd': '',
    'entities/monsters/skitter/skitter.tscn': '',
  })
  expect(auditAssets(f.ws)).toMatchObject({ problems: [], assets: 3, items: 2 })
})
test('each asset no entry covers is named, whatever its case or double extension', () => {
  const f = setup({
    ...kit,
    'entities/monsters/skitter/skitter.png': 'fixture',
    'ui/hud/beep.WAV': 'fixture',
    'common/kits/some_kit_two/crate.glb': 'fixture',
    'entities/monsters/skitter/growl.ogg.bak.png': 'fixture',
  })
  const covers = 'no files entry in assets/credits/credits.json covers it'
  expect(auditAssets(f.ws).problems).toEqual([
    `common/kits/some_kit_two/crate.glb: ${covers}`,
    `entities/monsters/skitter/growl.ogg.bak.png: ${covers}`,
    `entities/monsters/skitter/skitter.png: ${covers}`,
    `ui/hud/beep.WAV: ${covers}`,
  ])
})
test('add-ons, hidden and .gdignore folders, ignored and deleted files are skipped', () => {
  const f = setup({ ...kit, 'characters/old/old.png': 'fixture' })
  rmSync(join(f.ws.root, 'characters/old/old.png'))
  f.write('addons/godotsteam/editor/ui/steam.svg', 'fixture')
  f.write('.agents/skills/x/preview.png', 'fixture')
  f.write('addons/godotsteam/SOURCE.txt', 'fixture')
  f.write('docs/.gdignore', '')
  f.write('docs/diagram.png', 'fixture')
  f.write('tools/.gdignore', '')
  f.write('tools/fixtures/deep/art.png', 'fixture')
  f.write('.gitignore', '.tmp/\n/build/\n/assets/library/\n')
  f.write('build/linux/icon.png', 'fixture')
  f.write('assets/library/models/lib_kit/crate.glb', 'fixture')
  f.write('assets/library/models/lib_kit/SOURCE.txt', 'Lib Kit\n')
  expect(auditAssets(f.ws)).toMatchObject({ problems: [], assets: 2, items: 2 })
})
test('each item without an origin, a licence, files or a field its origin needs is named', () => {
  const f = setup({
    'assets/credits/credits.json': JSON.stringify({
      Someone: {
        items: {
          'AI Kit': { files: ['res://common/kits/ai_kit/'], licence: 'CC0 1.0', origin: 'AI' },
          'Bare Kit': { files: ['res://common/kits/bare_kit/'] },
          'Empty Kit': { files: [], licence: 'CC0 1.0', origin: 'made' },
          'Growls': {
            files: ['res://common/kits/growls/', 7],
            licence: 'terms',
            origin: 'generated',
            tool: '',
          },
          'Not an object': 'Some Kit',
          'Sourceless Kit': {
            files: ['res://common/kits/sourceless_kit/'],
            licence: 'CC0 1.0',
            origin: 'third-party',
          },
        },
      },
      Nobody: { url: 'https://example.com' },
      Nothing: 'Some Kit',
    }),
    'common/kits/ai_kit/a.glb': 'fixture',
    'common/kits/bare_kit/a.glb': 'fixture',
    'common/kits/empty_kit/a.glb': 'fixture',
    'common/kits/growls/a.glb': 'fixture',
    'common/kits/sourceless_kit/a.glb': 'fixture',
  })
  expect(auditAssets(f.ws).problems.toSorted()).toEqual(
    [
      'assets/credits/credits.json: Nobody: has no items object',
      'assets/credits/credits.json: Nothing: has no items object',
      'Someone / AI Kit: invalid origin',
      'Someone / Bare Kit: invalid origin',
      'Someone / Bare Kit: has no licence',
      'Someone / Empty Kit: has no files',
      'Someone / Growls: generated needs a tool',
      'Someone / Growls: generated needs a generated',
      'Someone / Growls: invalid res:// files entry',
      'Someone / Not an object: is not an object',
      'Someone / Sourceless Kit: third-party needs a source',
      'common/kits/empty_kit/a.glb: no files entry in assets/credits/credits.json covers it',
    ].toSorted(),
  )
})
test('each files entry that names no file or folder is named', () => {
  const f = setup({
    'assets/credits/credits.json': JSON.stringify({
      Someone: {
        items: {
          'Some Kit': {
            files: [
              'res://common/kits/some_kit/',
              'res://common/kits/some_kit/gone.glb',
              'res://common/kits/gone_kit/',
              'res://common/kits/some_kit/crate.glb/',
              'res://common/kits/some_kit/Textures',
              'common/kits/some_kit/crate.glb',
            ],
            licence: 'CC0 1.0',
            origin: 'made',
          },
        },
      },
    }),
    'common/kits/some_kit/crate.glb': 'fixture',
    'common/kits/some_kit/Textures/colormap.png': 'fixture',
  })
  const kitName = 'Someone / Some Kit'
  expect(auditAssets(f.ws).problems).toEqual([
    `${kitName}: res://common/kits/some_kit/gone.glb does not exist`,
    `${kitName}: res://common/kits/gone_kit/ does not exist`,
    `${kitName}: res://common/kits/some_kit/crate.glb/ does not exist`,
    `${kitName}: res://common/kits/some_kit/Textures does not exist`,
    `${kitName}: invalid res:// files entry`,
  ])
})
test('a SOURCE.txt in git is named, at the root too', () => {
  const f = setup({
    ...kit,
    'common/kits/some_kit/SOURCE.txt': 'Lib Kit\n',
    'SOURCE.txt': 'Lib Kit\n',
  })
  const keep =
    'only library packs keep a SOURCE.txt; list it in assets/credits/credits.json instead'
  expect(auditAssets(f.ws).problems).toEqual([
    `SOURCE.txt: ${keep}`,
    `common/kits/some_kit/SOURCE.txt: ${keep}`,
  ])
})
test('each file git holds from the library is named', () => {
  const f = setup({
    ...kit,
    'assets/library/.gdignore': '',
    'assets/library/models/lib_kit/crate.glb': 'fixture',
    'assets/library/models/lib_kit/SOURCE.txt': 'Lib Kit\n',
  })
  const out = 'the asset library stays out of git; copy the file to where it is used'
  expect(auditAssets(f.ws).problems).toEqual([
    `assets/library/.gdignore: ${out}`,
    `assets/library/models/lib_kit/SOURCE.txt: ${out}`,
    `assets/library/models/lib_kit/crate.glb: ${out}`,
  ])
})
