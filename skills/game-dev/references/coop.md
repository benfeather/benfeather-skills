# Co-op

Design for more than one player. Building it is the `godot` skill's multiplayer doc.

## Cooperation

- **Make it pay to work together.** Win conditions that are hard alone, shared information, and abilities that complement each other create fellowship. Check that the best move for one player doesn't regularly hurt the team.
- **Roles** give complementary decisions without leaving any player permanently unable to take part.
- **Communication**: pings, markers and readable status (who's down, where, how urgent), with alternatives to voice.

## The revive contract

Specify:

- what downs a player;
- who can revive whom, and how long it takes;
- what interrupts a revive, and how the reviver is protected;
- the bleed-out timeout and any resource cost;
- what happens when the whole team is down, and how players re-enter.

In playtests, check that a downed player still has something to do, and that one failure doesn't snowball into an unrecoverable wipe.

## Player count

- **Enumerate** 1 to N humans, with bots on and off, mixed skill, players arriving and leaving mid-fight, and the host disconnecting. Measure completion, the damage and down rate, time taken, participation and perceived pressure for each count.
- **Decide** what happens to objectives, the enemy budget, loot, ownership and difficulty when the count changes. Multiplying enemy health by the player count doesn't account for coordination or shared damage.
- **Bots that fill empty slots** let the game be tuned around a fixed team size, and make dropping in and out cheap. They need limits: no friendly fire, letting humans go first, and teleporting off-screen to rejoin the group.

## What each player sees

- Write down, for each feature, **what each copy sees**, including a late joiner and someone watching from across the map.
- **Readability at co-op distance**: a teammate's action, status and threats are readable at the distances and light levels players actually spread out to.
- **Fair warning for threats off-screen**: the warning in [feel.md](feel.md) holds for a teammate looking the other way.
- **Keep shared state shared**: every player sees the same world state. Cosmetic details (exact poses, particles) may differ between copies.
