"""blender-dev gui's startup script: start the MCP add-on's server on the asked port.

GUI Blender runs it with `--python gui_start.py -- PORT STATUS`. It starts the add-on's bridge
server on PORT (the add-on's own autostart would use the port in its preferences) and writes
STATUS, a JSON file blender-dev gui waits on: {"state": "listening", "pid", "port"}, or
{"state": "failed", "error", "message"} when the add-on is missing, offline or can't bind, or the
script itself fails. A Blender that failed quits, so none is left open with no add-on.
"""

import importlib
import json
import os
import sys
from types import ModuleType

import bpy

HOST = "localhost"


def write_status(path: str, status: dict[str, object]) -> None:
    """Writes `status` to `path` atomically, so a reader never sees half of it."""
    partial = f"{path}.partial"
    with open(partial, "w", encoding="utf-8") as file:
        json.dump({"version": 1, "pid": os.getpid(), **status}, file)
    os.replace(partial, path)


def addon_module() -> str | None:
    """The MCP add-on's module (`bl_ext.<repo>.mcp` as an extension), or None when not enabled."""
    for addon in bpy.context.preferences.addons:
        if addon.module == "mcp" or addon.module.endswith(".mcp"):
            return addon.module
    return None


def start_server(port: int) -> dict[str, object]:
    """Starts the add-on's bridge server on `port`, as its own start operator does."""
    name = addon_module()
    if name is None:
        return {
            "state": "failed",
            "error": "ADDON_MISSING",
            "message": "The MCP add-on isn't enabled in this Blender: install and enable it "
            + "(Home Manager's dotfiles.blender.extensions installs it), then start again.",
        }
    if not bpy.app.online_access:
        return {
            "state": "failed",
            "error": "ADDON_OFFLINE",
            "message": "Blender's online access is off, so the MCP add-on won't listen: turn on "
            + "Preferences > System > Network > Allow Online Access, then start again.",
        }
    server: ModuleType = importlib.import_module(f"{name}.mcp_to_blender_server")
    interactive: ModuleType = importlib.import_module(f"{name}.execute_interactive")
    if server.is_running():
        server.stop()
    try:
        server.start(HOST, port)
    except Exception as error:  # the add-on documents no narrower type
        return {
            "state": "failed",
            "error": "ADDON_NOT_LISTENING",
            "message": f"The MCP add-on couldn't listen on port {port}: {error}",
        }
    bpy.app.timers.register(
        interactive.run,
        first_interval=server.TIMER_INTERVAL_ACTIVE,
        persistent=True,
    )
    return {"state": "listening", "port": port}


def quit_blender() -> None:
    """Quits Blender, from a timer once its event loop runs."""
    bpy.ops.wm.quit_blender()


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(argv) != 2:
        sys.exit("usage: blender --python gui_start.py -- PORT STATUS")
    status = argv[1]
    # Any failure must still answer, or blender-dev gui waits to its deadline.
    answer: dict[str, object]
    try:
        answer = start_server(int(argv[0]))
    except Exception as error:
        answer = {
            "state": "failed",
            "error": "GUI_STARTUP_FAILED",
            "message": f"blender-dev's GUI startup script failed: {error!r}",
        }
    write_status(status, answer)
    if answer["state"] == "failed":
        bpy.app.timers.register(quit_blender)


main()
