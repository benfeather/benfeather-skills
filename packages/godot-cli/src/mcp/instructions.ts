// The repo MCP server's instructions: what to call first and when. Hosts load them every session,
// so the rules stay in AGENTS.md and each tool's detail in its description.

export const serverInstructions = `godot-dev runs this Godot repository's workflows. A failure returns a code, the failing output's tail and its log path; a job-backed tool returns a job id for godot_dev_job_inspect.

Start with godot_dev_doctor. Every tool acts on the checkout this server started in, named on each result's last line; for another checkout, such as your worktree, give the tool checkout:<its root>, or run godot-dev <operation> from its root. A fresh checkout runs godot_dev_setup once.

While editing: after GDScript changes, godot_dev_check_scripts with changed:true (it rewrites files: read them again); godot_dev_verify is the gate, static checks only; run tests (godot_dev_test with changed:true) and scenarios (godot_dev_scenario_affected, godot_dev_scenario_run) on demand. For a long run, godot_dev_job_start, then godot_dev_job_wait.

An open editor owns its checkout's files: change them through its tools (the godot-mcp-toolkit tools reach the main checkout's; godot_dev_mcp_call with checkout a worktree's); set and save a .tres resource's properties with resource_write, as execute_code reaches only a running game, and run godot_dev_editor_refresh after git or a formatter changes them. Clear a node's Resource property to null with node_set_property value null through godot_dev_mcp_call, whose route takes it where the toolkit's own tool refuses null, then save the scene. Start Godot only through these tools, or the open editor drops out of the MCP registry. godot_dev_merge lands a worktree's branch as a PR.`
