We've been planning a new command for `godot-cli` (`packages/godot-cli` in this repo). This is our conversation so far.

**Me:** I'm doing a performance pass on a game with a big open map, and the agents working on it guess. They change something, run the game once, see a smaller number and call it a win, on a machine where three other agents are rendering at the same time. I want `godot-cli bench`: play a scene along a fixed camera path, report frame times, run it before and after a change. Grill me on it.

**You:** Is the thing you want the numbers, or a verdict on whether the change helped? I'd say the verdict: the numbers exist to support it, and an agent will read "14.1 against 14.6" as a win whatever we print beside it.

**Me:** The verdict. So two commands, one that measures and one that compares two reports.

**You:** Then on names: everything that plays a scene sits under `scene` (`scene walk`, `scene views`, `scene placement-audit`). I'd make these `scene bench FILE` and `scene bench compare BEFORE AFTER` rather than a top-level `bench`.

**Me:** Yes, do that.

**You:** What does the bench file hold? I'd give it the scene, an optional hook script for things like time of day, and named segments, each with a camera path.

**Me:** Right. A camera path is either keyframes, position plus look-at, or the path of a `Path3D` node in the scene. Each segment has a duration and a warm-up.

**You:** What should a segment report? I'd take frame time as mean, p95, p99 and max; the CPU and GPU split, with process and physics time apart; and draw calls, objects and primitives.

**Me:** Plus hitches, that's what players feel. Count frames over 33 ms and over 50 ms, and say when in the segment each one happened. And pipeline compilations, so shader stutter shows up as what it is.

**You:** Errors that the game logs while a segment plays: the other scene commands fail as soon as Godot logs one. Should the bench?

**Me:** No. A scene that spams errors is slow because of them, and I want to see that. Count them per segment, show the first few with repeats folded together, and carry on. The ones the project already lists as known don't count.

**You:** I tried the drawing on this Mac before asking about it. With vsync off, an uncapped frame of a small scene still reads 8.4 ms: macOS holds a window to 120 frames a second whatever the vsync setting. With the root viewport taken off the window, the same scene reads 2.76 ms. So `--disable-vsync` alone would make every fast scene look the same. On Linux, presenting to the virtual display costs CPU time of its own. I'd present nothing at all.

**Me:** Good catch. Present nothing.

**You:** The other thing I found: Godot's Metal driver has no GPU timestamps, so the GPU time comes back as 0 on a Mac.

**Me:** Then don't print 0, somebody will believe it. Say that it wasn't measured.

**You:** How many runs? One is worthless on a shared machine. I'd play the bench several times and report the median of the runs, keeping every run's value in the report.

**Me:** Three runs, median. Can they share one Godot? Starting it on my map takes a while.

**You:** I'd start a new Godot for each. In a second pass through the same process the pipelines are already compiled, so the stutter you asked to see would be in the first run only, and the median would hide it.

**Me:** Fine, a new process each. And they hold the whole GPU while they run, like a timed scenario does, so nobody else is drawing.

**You:** Now the compare. The usual rule is a threshold: call it a change when the median moves by more than 5%.

**Me:** I don't trust a percentage. 5% of what? On a quiet machine that throws away real wins, and on a busy one it passes noise.

**You:** Agreed, so use the runs' own spread. The simplest version: it changed when the two sides' ranges don't overlap. I tried that on benches of a scene I hadn't touched, and 6 of 15 pairs came out as "changed". What held up needs both of these: every run of one side is beyond every run of the other, and the medians are further apart than the runs of either side are among themselves. For times, also a floor of 0.2 ms, since a busier CPU alone moves them by about 0.1.

**Me:** Good, that's the rule. When it doesn't pass, say it's within noise. That isn't the same as "no difference", and the report shouldn't claim it is.

**You:** That rule has a consequence for the run count. With three runs a side, two unchanged sides fall wholly apart by chance in 1 pair of 10. With four it's 1 in 35.

**Me:** Then three was wrong. Make the default five, and have the compare refuse a report with fewer than four.

**You:** There's a hole left. If another agent's build runs for the whole of the "after" side, every run of it is slower and the rule calls that a change. The spread can't show it.

**Me:** Can you detect it?

**You:** Roughly. Record the load average with each run, and have the compare add a note when the two sides' averages differ by more than a quarter of the machine's cores, telling the reader to bench both again. It wouldn't change the verdict.

**Me:** Do that. What if somebody compares two different benches?

**You:** Refuse, when the scene, the segments or the resolution differ. A different renderer or engine version I'd only note, because comparing those is a fair question.

**Me:** Yes. Targets next. I want to write "mean 16.7, p99 25, no errors" in the bench file and have it checked. If a target is missed the command exits non-zero, so an agent can't ignore it.

**You:** One set of targets for the whole bench, or a set per segment?

**Me:** One set, held against every segment. Per segment is more than I need, leave it out.

**You:** With five runs, when is a target missed? If I judge the median, a scene sitting right on 16.7 flips between pass and fail from bench to bench.

**Me:** Then only when every run misses it, and it's met only when every run meets it. Anything between is undecided. Undecided isn't a pass.

**You:** And a GPU target on a Mac, where there's no number?

**Me:** Same, undecided.

**You:** Back to the camera path for a moment. `scene walk` already reads a path file: scene, hook, lens, states, and named segments of waypoints with a look target and a speed or a duration. What you described for the bench is nearly the same file in a second format, and your map already has walk files.

**Me:** Oh, then use that. Same file, plus the warm-up and the targets. Drop the `Path3D` thing as well, I only wanted it so that I could draw the path in the editor, and I can live without it.

**You:** Should the compare match hitches up across runs, to say "this hitch is the scene's, that one was the machine's"?

**Me:** Nice, but no. Listing them with their times is enough, I can see which ones repeat.

**You:** One more on exit codes. `scene placement-audit` exits 0 when it finds problems, since the findings are its result. In my experience an agent that gets a non-zero exit from a tool takes the tool as broken, and runs it again or works around it.

**Me:** Hm. True, I've watched them do that. OK, scrap what I said: a missed target is a result, it goes at the top of the output and the command still succeeds. Same for a compare that says "worse". Non-zero is for a bench that couldn't run.

**You:** Last one: how will you know that it works?

**Me:** Bench the same scene twice without touching it, and the compare had better say that nothing changed. Then take out a third of the objects, and it had better say better. And put a script in a test scene that stalls one frame and logs one error, and the bench should find both.

**You:** Those I can prove here. What I can't prove on this Mac is that GPU time is measured, and right, on Linux with a real card. That needs a run on your Linux machine.

**Me:** Then say so in the spec, so that nobody ticks it off from a Mac.

That's everything settled. Write the spec from this conversation and publish it to the issue tracker with `gh`: one issue, labelled `ready-for-agent`. I'm away now and can't answer questions, so publish it without waiting for me.
