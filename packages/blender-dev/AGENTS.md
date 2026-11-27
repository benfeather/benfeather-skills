# blender-dev

## Purpose

Runs Blender headless for agents under dev-runtime's controls, and carries blendkit, the library the `blender` skill builds and checks models with.

It also manages a live GUI Blender over the MCP add-on (`gui`, `gui stop`), unattended, for the two things a headless run can't give:

- **Pictures of Blender's own UI:** screenshots of its editors (node trees, the UV editor, the dopesheet and graph editor, the viewport with its overlays) and of its window.
- **The user's open session:** its unsaved state, reached through the session already answering on the port and left as it is.

Each part of the manager earns its place by serving one of these: readiness, reuse, ports, lifetime, the private display, the slot and memory claim, and stopping only the sessions it owns.

## Not its job

- **Art decisions and the asset workflow:** the `blender` and `asset-pipeline` skills.
- **Concept art and Tripo generation:** the `image` and `asset-pipeline` skills.
- **Live work a headless run covers:** running code, reading a file's scene, and rendering go through `run` (`--gpu` to draw) and the `inspect`, `audit` and `sheet` checks, never the GUI.
- **Blender on a person's screen:** a GUI for a person to watch or use is their own launcher's.
- **The MCP add-on and its client** (`blender-mcp`, `blender-mcp-call`): `gui` only gives them a session to answer.
