# play registers as a holder but never queues

Every Godot process godot-dev starts takes an admission, with one exception in how it waits: `play`, the person's own interactive run, takes its engine slot and memory claim at once whatever the pools hold, and is listed as their holder. A person should not wait behind an agent's scenario (Dotfiles #247), and agents should not be admitted into memory the game is using. The pools can therefore be over their size while `play` runs; later launches wait until they are back under it.
