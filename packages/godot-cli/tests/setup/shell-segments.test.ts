// A shell line's simple commands, as the shell hooks read them.
import { expect, it } from 'vitest'

import { shellSegments } from '../../src/setup/shell-segments.ts'

it('a heredoc never closed hides the rest of the line, as the shell reads it all as the body', () => {
  expect(shellSegments('cat <<EOF\ngodot --headless\n')).toEqual([{ words: ['cat'], piped: false }])
})

it('an operator with no command before it makes none', () => {
  expect(shellSegments('(godot) ; ls')).toEqual([
    { words: ['godot'], piped: false },
    { words: ['ls'], piped: false },
  ])
})
