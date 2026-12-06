# Example issue

[NPGameDev/godot-mcp-toolkit#10](https://github.com/NPGameDev/godot-mcp-toolkit/issues/10): the maintainer traced it from the report alone, merged the fix PR and shipped it in the next release. It works because it is tested on the release and on `main` at a named commit, the repro is a few lines written for the report, and the cause is traced to a file and function.

````markdown
**Title:** resource_write saves int properties of a script resource as floats (price = 4.0)

- **Godot version:** 4.6.3.stable
- **OS:** Linux
- **Plugin version:** 1.0.3 (also reproduced on `main` at cd29a32)

**Steps to reproduce:**

1. Add a script resource whose script is not `@tool`:

   ```gdscript
   class_name E2EItem
   extends Resource

   @export var price: int = 0
   ```

   and a `res://item.tres` that uses it.

2. Call `resource_write` with `{"file_path": "res://item.tres", "properties": {"price": 4}}`.
3. Read `item.tres`.

**Expected:** `price = 4`

**Actual:** the call succeeds with no warnings, and the file reads `price = 4.0`.

**Cause:** Godot's JSON parser returns every number as a float, and `_apply_resource_properties` (`commands/resource_commands.gd`) passes it straight to `resource.set()`. In the editor a non-`@tool` script gets a placeholder instance, whose `set()` stores the Variant unconverted, so `ResourceSaver` writes the float.
````
