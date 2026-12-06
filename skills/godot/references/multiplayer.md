# Multiplayer

The high-level multiplayer API, host authority, and late joiners. Co-op design (roles, revives, scaling) is `game-dev`'s co-op doc. Testing with real copies is in [testing.md](testing.md).

## Authority

- **The host decides.** Game state is changed on the host and replicated out. A client sends intents, such as "use this", "fire at this aim" or "move by this input", and the host validates each one.
- **Authority is per node.** The default is peer 1, the host. `set_multiplayer_authority()` isn't replicated, so every peer calls it the same way, often from the node's name or spawn data. Children added later don't inherit a previously set authority automatically.
- **`@rpc`** defaults to `authority`, `call_remote`, `reliable`, channel 0. An `any_peer` RPC is an open entry point, so check `multiplayer.get_remote_sender_id()` and that the sender owns what it's addressing. Inside a `call_local` RPC on the host, the sender is 1, the host's own id. A sender of 0 means a direct call, not an RPC. Handle both.
- **RPC signatures and node paths must match on every peer.** Give replicated nodes stable names before adding them, since an auto-generated name like `@Node3D@12` differs between peers.

## Spawning and synchronising

- **`MultiplayerSpawner`** replicates nodes added under its `spawn_path`, either from scenes in its auto-spawn list or through `spawn(data)` with a `spawn_function`. The spawn function runs on every peer and returns a node that hasn't been added yet, and the spawner adds it.
- **`MultiplayerSynchronizer`** replicates the properties listed in its config. Properties in Always mode are sent unreliably every `replication_interval`. On Change mode is reliable and checks every `delta_interval`. Visibility filters decide which peers receive it. Turn off `public_visibility` to send only to an allowlist.
- **Channels**: give unrelated reliable streams their own channels so one doesn't block another. `unreliable_ordered` drops packets that arrive late.
- **Replicate state, never bones.** Send aim, action and start time, and let each copy pose its own figure ([animation.md](animation.md)). A remote figure is seen around 0.1 s late at about 20 Hz, and interpolating between samples cuts corners short.

## Late joiners

A client that joins late, after the host's state has changed, must see the same world. Past one-shot RPCs never reach it.

- **Derive state** from something shared, such as the run's seed or a synced game clock, or have the late joiner ask the host for a snapshot when it arrives.
- **Every feature's acceptance criteria say what a late joiner sees.** Test it with a real late-joining copy.
- **Synchronizers and spawns race the level build.** A synchronizer whose node doesn't exist yet on the client drops its data. Spawn into a level only after the client signals that its level is built.

## Connection

- **ENet drops a silent peer** after its timeout, which is at least 5 s. A main-thread freeze longer than that, such as a synchronous level build or a blocking load, disconnects clients ([architecture.md](architecture.md)).
- **Authentication** (`SceneMultiplayer.auth_callback`) must complete on both sides before the connection signals fire. It authenticates, but doesn't encrypt.
- **Steam**: GodotSteam (a third-party add-on) provides lobbies, a Steam networking peer and voice. Keep ENet for local testing copies. Check GodotSteam's release against the engine version before upgrading either.
