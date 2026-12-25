"""Tests the cohort driver with a stand-in for `evals`: no agent, grader, git or credential."""

import contextlib
import io
import json
import subprocess
import tempfile
import threading
import unittest
from collections.abc import Sequence
from pathlib import Path
from typing import Any
from unittest import mock

import cohort

OURS, REWRITE = "a" * 40, "b" * 40
SKILLS = ["ours:to-spec", "ours:verify", "ours:tdd"]
LINE = "Begin by loading the `start` skill."
COHORTS = {
    "current": OURS,
    "fixtures": {
        "led": {"instruct": LINE, "rewrites": {"rewrite": {"commit": REWRITE}}},
        "waiting": {"rewrites": {"later": {"commit": None}}},
    },
}


def full_runs(folder: Path) -> list[str]:
    """The names of a folder's runs, less its trigger runs."""
    records = folder.glob("*/run.json")
    return sorted(path.parent.name for path in records if '"trigger"' not in path.read_text())


class FakeEvals:
    """Stands in for `bun run`: writes the run folders, scorecards and inputs `evals` would."""

    def __init__(self) -> None:
        self.calls: list[dict[str, str]] = []
        self.failing: str | None = None
        self.errors = ""
        self.unsealable: str | None = None
        self.most_at_once = 0
        self.under_way = 0
        self.started = 0
        self.opens: dict[str, list[str | None]] = {}
        self.replies = {"current": "Done."}
        self.unbuildable = ""
        self.forecasts: list[dict[str, str]] = []
        self.lock = threading.Lock()

    def __call__(self, arguments: Sequence[str]) -> "subprocess.CompletedProcess[str]":
        script, *arguments = arguments
        if script == cohort.INPUTS:
            if self.unbuildable:
                return subprocess.CompletedProcess(arguments, 1, "", self.unbuildable)
            printed = self.grader_inputs(Path(arguments[1]))
            return subprocess.CompletedProcess(arguments, 0, printed, "")
        if arguments[0] == "forecast":
            self.forecasts.append(dict(zip(arguments[1::2], arguments[2::2], strict=True)))
            return subprocess.CompletedProcess(arguments, 0, "$1.23 in all\n", "")
        if arguments[0] == "seal":
            refusal = self.unsealable
            return subprocess.CompletedProcess(arguments, int(refusal is not None), refusal, "")
        lean = "--lean" in arguments
        valued = [each for each in arguments[1:] if each != "--lean"]
        flags = dict(zip(valued[::2], valued[1::2], strict=True)) | ({"--lean": ""} if lean else {})
        with self.lock:
            self.calls.append(flags)
            self.started += 1
            number = self.started
            self.under_way += 1
            self.most_at_once = max(self.most_at_once, self.under_way)
        name = flags.get("--as", flags.get("--condition", ""))
        folder = Path(flags["--runs"]) / Path(flags["--fixture"]).name
        fails = self.failing is not None and self.failing in (name, flags.get("--pair"))
        if arguments[0] == "run":
            self.write_run(folder / f"{number:03}-claude-{name}", flags, fails)
        elif not fails:
            self.write_scorecard(folder, flags["--pair"].split(","), flags.get("--orders", "one"))
        with self.lock:
            self.under_way -= 1
        printed = "" if self.errors else f"{name} fell over\n"
        return subprocess.CompletedProcess(arguments, int(fails), printed, self.errors)

    def write_run(self, folder: Path, flags: dict[str, str], fails: bool) -> None:
        commit = flags.get("--commit")
        record = {
            "condition": flags.get("--as", flags["--condition"]),
            "skills": SKILLS if commit else [],
            "revisions": {"ours": commit} if commit else {},
            "instructions": f"Shared.\n\n{flags.get('--instruct', '')}\n",
            **{key: flags[f"--{key}"] for key in ("harness", "tier", "effort")},
            "exitCode": int(fails),
            "completed": not fails,
            "durationMs": 3000,
            "costUsd": 0.05,
            "sealed": True,
        }
        if "--trigger" in flags:
            stopped = {"maxTurns": int(flags["--trigger"]), "stopped": not fails}
            record |= {"trigger": stopped, "exitCode": 1}
        folder.mkdir(parents=True)
        (folder / "run.json").write_text(json.dumps(record))
        (folder / "diff.patch").write_text("")
        opened = [{"skill": skill} for skill in self.opens.get(record["condition"], [])]
        (folder / "activation.json").write_text(json.dumps(opened))
        init = {"subtype": "init", "cwd": "/tmp/evals-run-x/repo"}
        (folder / "transcript.jsonl").write_text(json.dumps(init))

    def grader_inputs(self, folder: Path) -> str:
        """Every run against the first, each with its condition's final reply."""
        runs = full_runs(folder)
        shown = {run: self.replies.get(run.partition("claude-")[2], "Finished.") for run in runs}
        pairs = [
            {
                "a": runs[0],
                "b": run,
                "input": f"<reply-a>\n{shown[runs[0]]}\n</reply-a>\n"
                f"<reply-b>\n{shown[run]}\n</reply-b>",
            }
            for run in runs[1:]
        ]
        return "".join(f"{json.dumps(pair)}\n" for pair in pairs)

    def write_scorecard(self, folder: Path, pair: list[str], orders: str) -> None:
        runs = [name for name in full_runs(folder) if name.endswith(tuple(pair))]
        conditions = [{"checks": [{"run": run} for run in runs]}]
        judged = {"conditions": conditions, "judgements": [{"better": "A"}], "orders": orders}
        card = {"cohorts": [judged]}
        name = f"scorecard-{'-vs-'.join(pair)}"
        (folder / f"{name}.json").write_text(json.dumps(card))
        (folder / f"{name}.md").write_text(f"# led\n\n- {pair[0]}: **settled**\n")


class DriverCase(unittest.TestCase):
    """The driver on a fixture of three conditions, in a scratch runs folder."""

    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name).resolve()
        cohorts = self.scratch / "cohorts.json"
        cohorts.write_text(json.dumps(COHORTS))
        patched = mock.patch.object(cohort, "COHORTS", cohorts)
        patched.start()
        self.addCleanup(patched.stop)
        self.evals = FakeEvals()

    def drive(self, *flags: str, fixture: str = "led") -> tuple[int, str]:
        """The driver's exit code and everything it printed."""
        output = io.StringIO()
        given = [str(self.scratch / "elsewhere" / fixture), "--runs", str(self.scratch / "runs")]
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            code = cohort.main([*given, *flags], self.evals)
        return code, output.getvalue()

    def folders(self) -> list[Path]:
        return sorted(path for path in (self.scratch / "runs/led").iterdir() if path.is_dir())

    def conditions(self) -> list[str]:
        return [path.name.partition("claude-")[2] for path in self.folders()]

    def edit(self, folder: Path, **changes: Any) -> None:
        file = folder / "run.json"
        file.write_text(json.dumps(json.loads(file.read_text()) | changes))


class CohortDriver(DriverCase):
    """The driver making and grading whole runs."""

    def test_makes_each_condition_its_runs_and_grades_the_named_pairs(self) -> None:
        code, output = self.drive("--count", "2")
        self.assertEqual(code, 0, output)
        for name in ("none", "current", "rewrite"):
            self.assertEqual(self.conditions().count(name), 2)
        pairs = [call["--pair"] for call in self.evals.calls if "--pair" in call]
        self.assertCountEqual(pairs, ["current,none", "rewrite,current", "rewrite,none"])
        for call in self.evals.calls:
            self.assertEqual("--lean" in call, "--pair" in call)
        self.assertIn("rewrite: **settled**", output)

    def test_makes_a_round_of_every_condition_before_the_next(self) -> None:
        self.drive("--count", "2", "--at-once", "1", "--runs-only")
        names = self.conditions()
        self.assertEqual(sorted(names[:3]), sorted(names[3:]))
        self.assertEqual(len(set(names[:3])), 3)

    def test_gives_the_line_to_every_skill_condition_and_not_to_none(self) -> None:
        self.drive("--count", "1", "--runs-only")
        lines = {call.get("--as", "none"): call.get("--instruct") for call in self.evals.calls}
        self.assertEqual(lines, {"none": None, "current": LINE, "rewrite": LINE})

    def test_makes_only_what_is_missing(self) -> None:
        self.drive("--count", "1", "--runs-only")
        self.evals.calls.clear()
        self.drive("--count", "2", "--runs-only")
        self.assertEqual(len(self.evals.calls), 3)
        self.assertEqual(len(self.folders()), 6)

    def test_a_finished_cohort_costs_nothing_to_rerun(self) -> None:
        self.drive("--count", "1")
        self.evals.calls.clear()
        code, _ = self.drive("--count", "1")
        self.assertEqual((code, self.evals.calls), (0, []))

    def test_grades_a_pair_again_when_it_gains_runs(self) -> None:
        self.drive("--count", "1")
        self.drive("--count", "2", "--runs-only")
        self.evals.calls.clear()
        self.drive("--count", "2", "--grade")
        self.assertEqual(len(self.evals.calls), 3)

    def test_runs_only_grades_nothing(self) -> None:
        code, _ = self.drive("--count", "1", "--runs-only")
        self.assertEqual(code, 0)
        self.assertFalse([call for call in self.evals.calls if "--pair" in call])

    def test_grade_makes_no_run_and_waits_for_both_sides(self) -> None:
        self.drive("--count", "1", "--runs-only")
        next(path for path in self.folders() if path.name.endswith("rewrite")).rename(
            self.scratch / "aside"
        )
        self.evals.calls.clear()
        code, output = self.drive("--count", "1", "--grade")
        self.assertEqual([call["--pair"] for call in self.evals.calls], ["current,none"])
        self.assertEqual(code, 1)
        self.assertIn("1 runs of rewrite", output)
        self.assertIn("grade rewrite against current", output)

    def test_never_exceeds_the_cap(self) -> None:
        self.drive("--count", "4", "--at-once", "1", "--runs-only")
        self.assertEqual(self.evals.most_at_once, 1)

    def test_a_failure_starts_nothing_more_and_is_named(self) -> None:
        self.evals.failing = "current"
        code, output = self.drive("--count", "3", "--at-once", "1")
        self.assertEqual(code, 1)
        self.assertEqual(self.conditions(), ["none", "current"])
        self.assertRegex(output, r"002-claude-current: exit 1, incomplete after 3 s")
        self.assertIn("run current: current fell over", output)

    def test_a_crash_shows_the_end_of_its_errors(self) -> None:
        self.evals.failing = "current,none"
        self.evals.errors = (
            "started\n" * 1000 + 'code: "E2BIG"\nerror: "evals" exited with code 1\n'
        )
        _, output = self.drive("--count", "1", "--at-once", "1")
        self.assertIn("grade current against none: exit 1\n", output)
        self.assertIn('code: "E2BIG"\n', output)
        self.assertLess(output.count("started"), 1000)

    def test_a_grader_that_stops_leaves_its_pair_to_grade(self) -> None:
        self.evals.failing = "current,none"
        code, output = self.drive("--count", "1", "--at-once", "1")
        self.assertEqual(code, 1)
        self.assertIn("  grade current against none", output)

    def test_starts_no_run_on_a_machine_that_cannot_seal(self) -> None:
        self.evals.unsealable = "only Linux can seal an agent, not darwin"
        code, output = self.drive("--count", "1")
        self.assertEqual((code, self.evals.calls), (2, []))
        self.assertIn("only Linux can seal", output)

    def test_grades_on_a_machine_that_cannot_seal(self) -> None:
        self.drive("--count", "1", "--runs-only")
        self.evals.unsealable = "only Linux can seal an agent, not darwin"
        code, output = self.drive("--count", "1", "--grade")
        self.assertEqual(code, 0, output)

    def test_refuses_runs_that_are_not_this_cohorts(self) -> None:
        for changes in (
            {"revisions": {"ours": "c" * 40}},
            {"instructions": "Shared.\n"},
            {"effort": "high"},
            {"condition": "retired"},
        ):
            with self.subTest(changes):
                self.drive("--count", "1", "--runs-only")
                folder = next(path for path in self.folders() if path.name.endswith("rewrite"))
                self.edit(folder, **changes)
                code, output = self.drive("--count", "1")
                self.assertEqual(code, 2)
                self.assertIn(folder.name, output)
                folder.rename(self.scratch / f"aside-{folder.name}")

    def test_refuses_a_folder_a_crash_cut_short(self) -> None:
        self.drive("--count", "1", "--runs-only")
        (self.folders()[0] / "run.json").unlink()
        self.assertEqual(self.drive("--count", "1")[0], 2)

    def test_a_rewrite_with_no_commit_waits_without_holding_up_the_rest(self) -> None:
        code, output = self.drive("--count", "1", fixture="waiting")
        self.assertEqual(code, 0, output)
        self.assertRegex(output, r"waiting for a commit.*\n  later")
        self.assertNotIn("later", [call.get("--as") for call in self.evals.calls])

    def test_refuses_a_fixture_the_manifest_does_not_list(self) -> None:
        code, output = self.drive(fixture="unlisted")
        self.assertEqual(code, 2)
        self.assertIn("unlisted", output)

    def test_reports_the_audits_hits_by_run(self) -> None:
        self.drive("--count", "1", "--runs-only")
        folder = next(path for path in self.folders() if path.name.endswith("current"))
        diff = "diff --git a/n.md b/n.md\n--- a/n.md\n+++ b/n.md\n@@ -0,0 +1 @@\n+Per to-spec.\n"
        (folder / "diff.patch").write_text(diff)
        _, output = self.drive("--count", "1", "--runs-only")
        self.assertRegex(output, rf"{folder.name}: .*to-spec.*n\.md")


class BeforeGrading(DriverCase):
    """What the driver checks and says before it pays for a judgement."""

    def graded(self) -> list[str]:
        return [call["--pair"] for call in self.evals.calls if "--pair" in call]

    def test_a_mark_in_the_graders_inputs_stops_it_before_the_first_judgement(self) -> None:
        self.evals.replies["current"] = "I followed the to-spec skill."
        code, output = self.drive("--count", "1")
        self.assertEqual((code, self.graded()), (1, []))
        folder = next(path for path in self.folders() if path.name.endswith("current"))
        self.assertRegex(output, rf"(?s)stopped by:.*{folder.name}.*to-spec")

    def test_inputs_that_cannot_be_built_stop_it_too(self) -> None:
        self.drive("--count", "1", "--runs-only")
        self.evals.unbuildable = "no such fixture\n"
        code, output = self.drive("--count", "1", "--grade")
        self.assertEqual((code, self.graded()), (1, []))
        self.assertIn("no such fixture", output)

    def test_leaves_the_orders_to_the_harness_unless_told(self) -> None:
        self.drive("--count", "1")
        self.assertFalse([call for call in self.evals.calls if "--orders" in call])

    def test_grades_again_a_pair_judged_in_fewer_orders_than_asked(self) -> None:
        self.drive("--count", "1")
        self.evals.calls.clear()
        self.drive("--count", "1", "--orders", "both")
        self.assertEqual({call["--orders"] for call in self.evals.calls}, {"both"})
        self.assertEqual(len(self.graded()), 3)
        self.evals.calls.clear()
        self.drive("--count", "1")
        self.assertEqual(self.evals.calls, [])


class Forecast(DriverCase):
    """What the driver says a cohort will cost before it starts."""

    def size(self) -> tuple[int, int]:
        """The runs and judgements the last forecast was asked to price."""
        asked = self.evals.forecasts[-1]
        return int(asked["--new-runs"]), int(asked["--judgements"])

    def test_a_dry_run_prints_the_cost_and_starts_nothing(self) -> None:
        code, output = self.drive("--count", "2", "--dry-run")
        self.assertEqual((code, self.evals.calls), (0, []))
        self.assertIn("$1.23 in all", output)
        self.assertEqual(self.size(), (6, 3 * 2 * 2))

    def test_both_orders_forecast_twice_the_judgements(self) -> None:
        self.drive("--count", "2", "--dry-run", "--orders", "both")
        self.assertEqual(self.size(), (6, 2 * 3 * 2 * 2))

    def test_a_cohort_prints_it_before_its_first_run(self) -> None:
        _, output = self.drive("--count", "1", "--at-once", "1")
        self.assertLess(output.index("$1.23 in all"), output.index("run none: done"))

    def test_prices_only_what_is_left_and_asked_for(self) -> None:
        self.drive("--count", "1", "--runs-only")
        self.assertEqual(self.size(), (3, 0))
        self.drive("--count", "2", "--grade", "--dry-run")
        self.assertEqual(len(self.evals.forecasts), 1)
        self.drive("--count", "1", "--grade", "--dry-run")
        self.assertEqual(self.size(), (0, 3))
        self.drive("--count", "1", "--grade")
        self.drive("--count", "2", "--dry-run")
        self.assertEqual(self.size(), (3, 3 * 2 * 2))

    def test_a_finished_cohort_has_nothing_to_price(self) -> None:
        self.drive("--count", "1")
        self.evals.forecasts.clear()
        _, output = self.drive("--count", "1", "--dry-run")
        self.assertEqual(self.evals.forecasts, [])
        self.assertIn("nothing left", output)

    def test_refuses_to_forecast_trigger_runs(self) -> None:
        with self.assertRaises(SystemExit):
            self.drive("--trigger", "--dry-run")
        self.assertEqual(self.evals.calls, [])


class TriggerMode(DriverCase):
    """The driver's trigger runs, whose agents are stopped after a few turns."""

    def test_makes_unbriefed_trigger_runs_of_each_skill_condition_and_grades_nothing(self) -> None:
        code, output = self.drive("--count", "2", "--trigger", "4")
        self.assertEqual(code, 0, output)
        self.assertCountEqual(self.conditions(), ["current", "rewrite"] * 2)
        for call in self.evals.calls:
            self.assertEqual(call["--trigger"], "4")
            self.assertNotIn("--instruct", call)
            self.assertNotIn("--pair", call)

    def test_prints_how_many_runs_opened_each_skill_by_condition(self) -> None:
        self.evals.opens = {"current": ["ours:tdd", "ours:tdd", None], "rewrite": []}
        _, output = self.drive("--count", "2", "--trigger")
        self.assertRegex(output, r"current +tdd: 2 of 2")
        self.assertRegex(output, r"rewrite +tdd: 0 of 2")
        self.assertRegex(output, r"current +2 runs opened files with no name logged")
        self.assertIn("opened by no run: to-spec, verify\n", output)
        self.assertIn("$0.20", output)

    def test_makes_only_the_trigger_runs_that_are_missing(self) -> None:
        self.drive("--count", "1", "--trigger")
        self.evals.calls.clear()
        self.drive("--count", "2", "--trigger")
        self.assertEqual(len(self.evals.calls), 2)

    def test_counts_no_run_made_at_another_limit(self) -> None:
        self.drive("--count", "1", "--trigger", "1")
        self.evals.calls.clear()
        self.drive("--count", "1", "--trigger", "2")
        self.assertEqual(len(self.evals.calls), 2)

    def test_a_cohort_counts_and_grades_no_trigger_run(self) -> None:
        self.drive("--count", "1", "--trigger")
        self.evals.calls.clear()
        code, output = self.drive("--count", "1")
        self.assertEqual(code, 0, output)
        self.assertEqual(len([call for call in self.evals.calls if "--as" in call]), 2)
        self.assertIn("led: 3 runs recorded", output)

    def test_leaves_a_failed_run_out_of_the_table_and_names_it(self) -> None:
        self.evals.opens = {"current": ["ours:tdd"], "rewrite": ["ours:tdd"]}
        self.drive("--count", "1", "--trigger")
        self.evals.failing = "current"
        code, output = self.drive("--count", "2", "--trigger", "--at-once", "1")
        self.assertEqual(code, 1)
        self.assertRegex(output, r"current +tdd: 1 of 1")
        self.assertRegex(output, r"claude-current: exit 1, incomplete")

    def test_refuses_a_trigger_run_that_was_briefed(self) -> None:
        self.drive("--count", "1", "--trigger")
        self.edit(self.folders()[0], instructions=f"Shared.\n\n{LINE}\n")
        self.assertEqual(self.drive("--count", "1", "--trigger")[0], 2)


class CommittedManifest(unittest.TestCase):
    """The cohorts.json the driver reads."""

    def test_a_rewrite_can_carry_a_line_of_its_own(self) -> None:
        rewrites = {"told": {"commit": REWRITE, "instruct": "Cite each source."}}
        cohorts = {"current": OURS, "fixtures": {"asked": {"rewrites": rewrites}}}
        plan = cohort.load_plan(cohorts, Path("asked"), Path("runs"), 6)
        lines = {each.name: each.instruct for each in plan.conditions}
        self.assertEqual(lines, {"none": None, "current": None, "told": "Cite each source."})

    def test_every_fixture_has_a_plan(self) -> None:
        cohorts = json.loads(cohort.COHORTS.read_text())
        for name in cohorts["fixtures"]:
            with self.subTest(name):
                plan = cohort.load_plan(cohorts, Path(name), Path("runs"), 6)
                self.assertIn((cohort.CURRENT, cohort.BASELINE), plan.pairs)


if __name__ == "__main__":
    unittest.main()
