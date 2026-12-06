# Art direction and assets

Setting a visual target, judging look work against it, and choosing assets. Making images is the `image` skill's, and making models is `blender`'s.

## The visual target

- **Write the direction as rules you can observe**: colour roles (what a colour means in play), the shape language, value structure, lighting, camera and motion. Keep the invariants (what never changes) apart from what each asset may vary.
- **Approve one target first**: a scene with several elements, shown over both a common and a worst-case background, at the size it appears in the game. Only then make more assets in that style.
- **Gameplay reads first**: what can be touched, what's dangerous and where collision is must be unambiguous in the art. The look never hides them.
- **Drift**: when assets start to drift from the target, go back to the approved reference rather than copying the latest asset.

## Judging look work

- **Use fixed concept images.** Each round is shot at the same framings as the concept and tiled beside it, so rounds compare like with like.
- **A fresh reviewer with a checklist comes first**, before the human, and not the author (the `godot` skill's verify doc).
- **Three rounds judged by agents, then the human.** Agents' rounds chase whatever detail the concept shows that the game doesn't; the human's notes from play are what move the look. After three, show the human the latest round beside the first and the concept, and wait for their word.
- **Look work takes several rounds**: budget for them. Each human ruling ("darker nights", "sparser lights") goes into the direction document so later work doesn't repeat it.
- **Anti-aliasing, exposure and similar look calls** are the human's. Measure the options, then show them.

## Sourcing

- **One house source per view**: clips from two animation packs, or models from two kits, clash. Choose the source per view before sourcing anything, and convert outliers to its style.
- **Prefer assets that already fit** over procedural correction. An asset that needs heavy correction is the wrong asset.
- **Try it on the bench before buying**: test the asset in the engine, on the real character or scene.

## Licences and provenance

- **Check each licence in writing before use**: whether it allows commercial games, redistribution in the shipped build, editable source in a public repository, AI processing, and modification. "Free" and "generated" are not licences.
- **Keep a manifest per asset**: a stable ID, its path, source and URL, author, licence, date, the tool and model version for generated work, derivatives made from it, and required attribution. Carry attribution through every conversion. Keep proof of purchase out of public repositories.
- **Flag uncertain rights** for the human before the asset ships.
