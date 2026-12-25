#!/usr/bin/env python3
"""Runs one fixture's cohort and grades it, picking up wherever the last call stopped.

A cohort is the fixture under `none`, under `current` (our skills at the commit cohorts.json names)
and under each rewrite cohorts.json lists for it, the same number of runs each. Runs a folder
already records are skipped, and judgements already made are reused. `current` is graded against
`none`, and each rewrite against `current` and against `none`, once both sides have all their runs.
What is left to do is priced before it starts, and nothing is graded while the grader's inputs hold
a mark that could give a run away.

With --trigger it asks a cheaper question: which skills an agent opens when nothing tells it to.
Each skill condition gets runs without cohorts.json's line, stopped after a few turns, and the
summary is how many of them opened each skill. Those runs are never graded or counted toward the
cohort.
"""

import argparse
import json
import re
import subprocess
import sys
import tempfile
import threading
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from blinding_audit import audit, audit_inputs
from openings import Made, openings

ROOT = Path(__file__).resolve().parents[2]
COHORTS = ROOT / "evals/cohorts.json"
# The script that prints every input a fixture's grader would get.
INPUTS = "packages/evals/scripts/grader-inputs.ts"
BASELINE = "none"
CURRENT = "current"
# The agent every run is made with, as `evals run` takes it and run.json records it.
AGENT = {"harness": "claude", "tier": "deep", "effort": "medium"}
# How many turns a trigger run gets. In #243's cohorts, 64 of the 74 skills an agent opened with no
# line or other skill sending it there were open by its third reply; most later ones came mid-task.
TRIGGER_TURNS = 3
# How much of a failed step's stderr to show: enough for a Bun crash's error, code and stack.
ERROR_LINES = 25

# Runs `bun run` with these arguments, `evals` or a script first, and returns how it ended.
BunRun = Callable[[Sequence[str]], "subprocess.CompletedProcess[str]"]


class CohortError(Exception):
    """The cohort can't be run or graded as asked; the message says why."""


@dataclass(frozen=True)
class Condition:
    """What a run's agent is given: our skills at a commit, or none, and a line of instruction."""

    name: str
    commit: str | None = None
    instruct: str | None = None

    def arguments(self) -> list[str]:
        """How `evals run` names it."""
        if self.commit is None:
            return ["--condition", self.name]
        line = [] if self.instruct is None else ["--instruct", self.instruct]
        return ["--condition", "ours", "--as", self.name, "--commit", self.commit, *line]


@dataclass(frozen=True)
class Plan:
    """A fixture's conditions, how many runs each gets, and the rewrites that have no commit yet.

    `lines` holds each line of instruction the fixture's cohort gives a condition. `turns` is where
    this plan's runs are stopped, when they are trigger runs. `orders` is how many orders each pair
    is judged in, or None for `evals scorecard`'s default.
    """

    fixture: Path
    runs: Path
    count: int
    conditions: tuple[Condition, ...]
    pending: tuple[str, ...]
    lines: frozenset[str]
    turns: int | None = None
    orders: str | None = None

    @property
    def folder(self) -> Path:
        """Where the fixture's run folders and scorecards go."""
        return self.runs / self.fixture.name

    @property
    def where(self) -> list[str]:
        """The flags that tell `evals` the fixture and where its runs are."""
        return ["--fixture", str(self.fixture), "--runs", str(self.runs)]

    @property
    def pairs(self) -> list[tuple[str, str]]:
        """The pairs to grade: `current` against none, then each rewrite against `current` and none.

        A rewrite can beat a skill that itself loses to no skills, so beating `current` alone says
        too little.
        """
        rewrites = [each.name for each in self.conditions if each.name not in (BASELINE, CURRENT)]
        against = [(name, other) for name in rewrites for other in (CURRENT, BASELINE)]
        return [(CURRENT, BASELINE), *against]


@dataclass(frozen=True)
class Run:
    """A recorded run: its folder and what its run.json holds."""

    folder: Path
    record: dict[str, Any]

    @property
    def condition(self) -> str:
        """The condition it was made under."""
        return self.record["condition"]

    @property
    def failure(self) -> str | None:
        """How the agent failed, or None when it finished."""
        code, completed = self.record["exitCode"], self.record["completed"]
        stopped = self.record.get("trigger", {}).get("stopped", False)
        if stopped or (code == 0 and completed):
            return None
        ending = "" if completed else ", incomplete"
        return f"exit {code}{ending} after {self.record['durationMs'] / 1000:.0f} s"


def load_plan(cohorts: dict[str, Any], fixture: Path, runs: Path, count: int) -> Plan:
    """The plan for a fixture, from what cohorts.json lists for its folder's name."""
    listed = cohorts["fixtures"].get(fixture.name)
    if listed is None:
        raise CohortError(f"cohorts.json lists no {fixture.name}: {', '.join(cohorts['fixtures'])}")
    line = listed.get("instruct")
    commits = {name: rewrite["commit"] for name, rewrite in listed["rewrites"].items()}
    ours = {CURRENT: cohorts["current"], **{name: at for name, at in commits.items() if at}}
    short = [name for name, commit in ours.items() if not re.fullmatch("[0-9a-f]{40}", commit)]
    if short:
        raise CohortError(f"cohorts.json gives no full commit id for {', '.join(short)}")
    own = {name: rewrite.get("instruct", line) for name, rewrite in listed["rewrites"].items()}
    conditions = [Condition(name, commit, own.get(name, line)) for name, commit in ours.items()]
    pending = tuple(name for name, commit in commits.items() if not commit)
    lines = frozenset(each.instruct for each in conditions if each.instruct)
    return Plan(fixture, runs, count, (Condition(BASELINE), *conditions), pending, lines)


def trigger_plan(plan: Plan, turns: int) -> Plan:
    """The plan for trigger runs: each skill condition without its line, stopped after `turns`."""
    skilled = tuple(replace(each, instruct=None) for each in plan.conditions if each.commit)
    return replace(plan, conditions=skilled, turns=turns)


def misfit(run: Run, plan: Plan) -> str | None:
    """Why a run is no part of the plan's cohort, or None when it is."""
    condition = next((each for each in plan.conditions if each.name == run.condition), None)
    if condition is None:
        return f"cohorts.json has no condition {run.condition}"
    made_with = {key: run.record.get(key) for key in AGENT}
    if made_with != AGENT:
        return f"made with {made_with}, not {AGENT}"
    if list(run.record["revisions"].values()) != ([condition.commit] if condition.commit else []):
        return f"made from {run.record['revisions']}, not {condition.commit}"
    told = plan.lines.intersection(run.record.get("instructions", "").splitlines())
    if told != ({condition.instruct} if condition.instruct else set()):
        return "its instructions don't match the line cohorts.json gives its condition"
    return None


def recorded(plan: Plan) -> list[Run]:
    """The plan's recorded runs, oldest first; a folder that isn't one of its runs is an error.

    Trigger runs are no part of a cohort, nor of a plan that stops its runs at another turn.
    """
    folders = sorted(path for path in plan.folder.glob("*") if path.is_dir())
    runs: list[Run] = []
    problems: list[str] = []
    for folder in folders:
        try:
            run = Run(folder, json.loads((folder / "run.json").read_text()))
        except (FileNotFoundError, json.JSONDecodeError):
            problems.append(f"{folder.name}: no readable run.json")
            continue
        if run.record.get("trigger", {}).get("maxTurns") != plan.turns:
            continue
        problem = misfit(run, plan)
        if problem is not None:
            problems.append(f"{folder.name}: {problem}")
        runs.append(run)
    if problems:
        raise CohortError("\n  ".join([f"move these out of {plan.folder}:", *problems]))
    return runs


def tally(plan: Plan, runs: Iterable[Run]) -> dict[str, int]:
    """How many runs each condition has."""
    made = [run.condition for run in runs]
    return {each.name: made.count(each.name) for each in plan.conditions}


def to_make(plan: Plan, runs: Iterable[Run]) -> list[Condition]:
    """The runs left to make, a round of every condition at a time, so none is made all at once."""
    made = tally(plan, runs)
    rounds = range(plan.count)
    return [each for turn in rounds for each in plan.conditions if made[each.name] <= turn]


def why(result: "subprocess.CompletedProcess[str]") -> str:
    """How `evals` failed: the last line it printed, or its exit code, then its last errors."""
    printed = result.stdout.strip().splitlines()
    errors = result.stderr.strip().splitlines()[-ERROR_LINES:]
    return "\n    ".join([printed[-1] if printed else f"exit {result.returncode}", *errors])


def at_once(jobs: Sequence[tuple[str, Sequence[str]]], limit: int, bun: BunRun) -> list[str]:
    """Runs named `evals` commands, a few at once, and returns what failed.

    The first failure lets the ones under way finish and starts no more: a usage limit fails
    everything after it too, and each would be recorded as a failed run.
    """
    stop = threading.Event()

    def attempt(job: tuple[str, Sequence[str]]) -> str | None:
        name, arguments = job
        if stop.is_set():
            return None
        result = bun(["evals", *arguments])
        if result.returncode == 0:
            print(f"{name}: done", file=sys.stderr, flush=True)
            return None
        stop.set()
        return f"{name}: {why(result)}"

    with ThreadPoolExecutor(limit) as pool:
        return [failure for failure in pool.map(attempt, jobs) if failure is not None]


def check_seal(bun: BunRun) -> None:
    """Refuses a machine whose agents could read the fixtures and other runs on its disk."""
    result = bun(["evals", "seal", "--harness", AGENT["harness"]])
    if result.returncode != 0:
        raise CohortError(f"no run started, as this machine can't seal its agent: {why(result)}")


def make_runs(plan: Plan, limit: int, bun: BunRun) -> list[str]:
    """Makes the runs left to make, and returns what failed."""
    agent = [part for key, value in AGENT.items() for part in (f"--{key}", value)]
    limit_turns = [] if plan.turns is None else ["--trigger", str(plan.turns)]
    left = to_make(plan, recorded(plan))
    jobs = [
        (f"run {each.name}", ["run", *plan.where, *each.arguments(), *agent, *limit_turns])
        for each in left
    ]
    if jobs:
        check_seal(bun)
    return at_once(jobs, limit, bun)


def scorecard(plan: Plan, pair: tuple[str, str]) -> Path:
    """A pair's scorecard, as `evals scorecard --pair` names it."""
    return plan.folder / f"scorecard-{pair[0]}-vs-{pair[1]}.json"


def is_graded(plan: Plan, pair: tuple[str, str], runs: Iterable[Run]) -> bool:
    """Whether a pair's scorecard covers exactly its recorded runs, with every judgement made.

    One made in other orders than the plan asks for doesn't count.
    """
    try:
        cohorts = json.loads(scorecard(plan, pair).read_text())["cohorts"]
    except (FileNotFoundError, json.JSONDecodeError):
        return False
    if plan.orders and any(each.get("orders", "both") != plan.orders for each in cohorts):
        return False
    summaries = [each for cohort in cohorts for each in cohort["conditions"]]
    covered = {check["run"] for each in summaries for check in each["checks"]}
    judgements = [each for cohort in cohorts for each in cohort["judgements"]]
    asked_again = any(each.get("unreadable") in ("failed", "skipped") for each in judgements)
    return covered == {run.folder.name for run in runs if run.condition in pair} and not asked_again


def to_grade(plan: Plan, runs: Sequence[Run]) -> list[tuple[str, str]]:
    """The pairs with all their runs made and no whole scorecard yet."""
    made = tally(plan, runs)
    ready = [pair for pair in plan.pairs if min(made[name] for name in pair) >= plan.count]
    return [pair for pair in ready if not is_graded(plan, pair, runs)]


def forecast(plan: Plan, stages: tuple[bool, bool], bun: BunRun) -> str:
    """What the runs and judgements left in these stages will cost, as `evals forecast` prices them.

    It counts every judgement of a pair left to grade, though those already logged are reused.
    """
    making, grading = stages
    runs = recorded(plan)
    new = [each.name for each in to_make(plan, runs)] if making else []
    sizes = {name: made + new.count(name) for name, made in tally(plan, runs).items()}
    left = [
        (one, other)
        for one, other in (plan.pairs if grading else [])
        if min(sizes[one], sizes[other]) >= plan.count
        and ({one, other} & {*new} or not is_graded(plan, (one, other), runs))
    ]
    judgements = sum(sizes[one] * sizes[other] for one, other in left)
    judgements *= 2 if plan.orders == "both" else 1
    if not new and not judgements:
        return "forecast: nothing left to pay for"
    size = ["--new-runs", str(len(new)), "--judgements", str(judgements)]
    result = bun(["evals", "forecast", *plan.where, *size])
    if result.returncode != 0:
        raise CohortError(f"nothing started, as its cost can't be forecast: {why(result)}")
    return f"forecast: {result.stdout.strip()}"


def input_marks(plan: Plan, runs: Sequence[Run], bun: BunRun) -> list[str]:
    """What in the grader's inputs could give a run away, by run; or why they can't be built."""
    built = bun([INPUTS, str(plan.fixture), str(plan.folder)])
    if built.returncode != 0:
        return [f"nothing graded, as the grader's inputs can't be audited: {why(built)}"]
    with tempfile.TemporaryDirectory() as scratch:
        inputs = Path(scratch) / "inputs.jsonl"
        inputs.write_text(built.stdout)
        marked = audit_inputs(inputs, [run.folder for run in runs])["runs"]
    return [
        f"nothing graded, as the grader's input gives {run} away: {', '.join(map(repr, marks))}"
        for run, marks in marked.items()
    ]


def grade(plan: Plan, limit: int, bun: BunRun) -> list[str]:
    """Grades each pair that is ready, in the grader's lean call, and returns what failed.

    No pair is graded while the blinding audit finds a mark in the grader's inputs.
    """
    runs = recorded(plan)
    ready = to_grade(plan, runs)
    marks = input_marks(plan, runs, bun) if ready else []
    if marks:
        return marks
    orders = ["--orders", plan.orders] if plan.orders else []
    jobs = [
        (
            f"grade {one} against {other}",
            ["scorecard", *plan.where, "--lean", *orders, "--pair", f"{one},{other}"],
        )
        for one, other in ready
    ]
    return at_once(jobs, limit, bun)


def section(title: str, lines: Sequence[str]) -> list[str]:
    """A titled list, or the title with `none`."""
    return [f"{title}:", *(f"  {line}" for line in lines)] if lines else [f"{title}: none"]


def left_over(plan: Plan, runs: Sequence[Run], grading: bool) -> list[str]:
    """What is still to do in this mode: runs to make, then pairs to grade."""
    made = tally(plan, runs)
    left = [
        f"{plan.count - number} runs of {name}"
        for name, number in made.items()
        if number < plan.count
    ]
    if grading:
        ungraded = [pair for pair in plan.pairs if not is_graded(plan, pair, runs)]
        left += [f"grade {one} against {other}" for one, other in ungraded]
    return left


def summary(plan: Plan, runs: Sequence[Run], left: Sequence[str]) -> list[str]:
    """What is recorded, what the audit found, each verdict, and what is left."""
    counts = ", ".join(f"{name} {number}" for name, number in tally(plan, runs).items())
    failed = [f"{run.folder.name}: {run.failure}" for run in runs if run.failure]
    hits = [
        f"{run}: {hit}" for run, found in audit(run.folder for run in runs).items() for hit in found
    ]
    verdicts: list[str] = []
    for pair in plan.pairs:
        if is_graded(plan, pair, runs):
            report = scorecard(plan, pair).with_suffix(".md")
            lines = [line for line in report.read_text().splitlines() if line.startswith("- ")]
            verdicts += [str(report), *(f"  {line}" for line in lines)]
    return [
        f"{plan.fixture.name}: {len(runs)} runs recorded, {plan.count} wanted of each ({counts})",
        *section("failed runs (delete a folder to make it again)", failed),
        *section("blinding defects", hits),
        *section("scorecards", verdicts),
        *section("waiting for a commit in cohorts.json", plan.pending),
        *section("left", left),
    ]


def drive(plan: Plan, limit: int, stages: tuple[bool, bool], bun: BunRun) -> int:
    """Makes runs, grades them, or both, as `stages` says; prints the summary; returns the code."""
    making, grading = stages
    failures = make_runs(plan, limit, bun) if making else []
    if grading and not failures:
        failures = grade(plan, limit, bun)
    runs = recorded(plan)
    left = left_over(plan, runs, grading)
    stopped = section("stopped by", failures) if failures else []
    print("\n".join([*summary(plan, runs, left), *stopped]))
    return 1 if left or failures else 0


def trigger_summary(plan: Plan, runs: Sequence[Run], left: Sequence[str]) -> list[str]:
    """How many trigger runs of each condition opened each skill, what they cost, what is left."""
    whole = {
        each.name: [run for run in runs if run.condition == each.name and run.failure is None]
        for each in plan.conditions
    }
    made = {
        name: Made(ran[0].record["skills"], [run.folder for run in ran])
        for name, ran in whole.items()
        if ran
    }
    cost = sum(run.record["costUsd"] or 0 for run in runs)
    return [
        f"{plan.fixture.name}: {len(runs)} unbriefed runs, {plan.turns} turns each, ${cost:.2f}",
        *section("runs that opened each skill", openings(made)),
        *section(
            "failed runs (delete a folder to make it again)",
            [f"{run.folder.name}: {run.failure}" for run in runs if run.failure],
        ),
        *section("waiting for a commit in cohorts.json", plan.pending),
        *section("left", left),
    ]


def drive_trigger(plan: Plan, limit: int, bun: BunRun) -> int:
    """Makes a trigger plan's runs, prints what they opened, and returns the code."""
    failures = make_runs(plan, limit, bun)
    runs = recorded(plan)
    left = left_over(plan, runs, grading=False)
    stopped = section("stopped by", failures) if failures else []
    print("\n".join([*trigger_summary(plan, runs, left), *stopped]))
    return 1 if left or failures else 0


def bun_run(arguments: Sequence[str]) -> "subprocess.CompletedProcess[str]":
    """Runs `bun run` at this repo's root, where Bun reads the `.env` that holds the token."""
    return subprocess.run(["bun", "run", *arguments], cwd=ROOT, capture_output=True, text=True)


def positive(text: str) -> int:
    """A whole number of at least 1."""
    number = int(text)
    if number < 1:
        raise ValueError
    return number


def main(arguments: Sequence[str], bun: BunRun = bun_run) -> int:
    """Drives the cohort the command line names, and returns the exit code."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path, help="the fixture's folder, in this repo or another")
    parser.add_argument("--runs", type=Path, required=True, help="where run folders go")
    parser.add_argument("--count", type=positive, default=6, help="runs per condition (6)")
    parser.add_argument("--at-once", type=positive, default=2, help="how many go at once (2)")
    parser.add_argument("--orders", choices=("one", "both"), help="orders of each pair to judge")
    parser.add_argument("--dry-run", action="store_true", help="print the forecast, and stop")
    stage = parser.add_mutually_exclusive_group()
    stage.add_argument("--runs-only", action="store_true", help="make runs, and grade nothing")
    stage.add_argument("--grade", action="store_true", help="grade what is made, and run nothing")
    stage.add_argument(
        "--trigger",
        type=positive,
        nargs="?",
        const=TRIGGER_TURNS,
        metavar="TURNS",
        help=f"make unbriefed runs stopped after TURNS ({TRIGGER_TURNS}), and count what they open",
    )
    given = parser.parse_args(arguments)
    if given.dry_run and given.trigger is not None:
        parser.error("--dry-run forecasts a cohort, not trigger runs")
    try:
        cohorts = json.loads(COHORTS.read_text())
        plan = load_plan(cohorts, given.fixture.resolve(), given.runs.resolve(), given.count)
        if given.trigger is not None:
            return drive_trigger(trigger_plan(plan, given.trigger), given.at_once, bun)
        plan = replace(plan, orders=given.orders)
        stages = (not given.grade, not given.runs_only)
        print(forecast(plan, stages, bun), flush=True)
        return 0 if given.dry_run else drive(plan, given.at_once, stages, bun)
    except CohortError as error:
        print(error, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
