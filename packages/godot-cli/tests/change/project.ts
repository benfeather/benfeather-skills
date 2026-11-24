// A minimal Godot project for the change tests: two tests, one loading the torch through the run
// and one the clock; the Lobby autoload loads the crew's names; a .gdignore'd folder and a page.

export const godotProject: Readonly<Record<string, string>> = {
  'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
  'game/lobby.gd': 'extends Node\nconst Names := preload("res://game/names.gd")\n',
  'game/names.gd': 'extends RefCounted\n',
  'game/run.gd': 'class_name Run\nextends Node\nvar torch: Torch\n',
  'items/torch.gd': 'class_name Torch\nextends Node\n',
  'items/torch.gd.uid': 'uid://torch\n',
  'items/clock.gd': 'class_name Clock\nextends Node\n',
  'levels/unused.gd': 'extends Node\n',
  'tests/run_test.gd': 'extends SceneTree\nvar run: Run\n',
  'tests/clock_test.gd': 'extends SceneTree\nvar clock: Clock\n',
  'docs/.gdignore': '',
  'docs/concept.gd': 'extends Node\n',
  'notes.md': '# Notes\n',
}

/** The project's tests, sorted. */
export const projectTests = ['tests/clock_test.gd', 'tests/run_test.gd']
