"""What the conversation settled, each as a test of one passage of a spec.

A test asks for the terms that a passage stating the decision can hardly do without, each with its
synonyms, so that a spec may word a decision its own way. Where the conversation changed its mind,
the terms are those of the final decision alone.
"""

import re
from collections.abc import Callable

NOT = r"(?:not|n't|never|no|nor|without|cannot|rather than|instead of)\b"
RUNS = r"\b(?:runs?|plays?|passes|repeats?|repetitions?|samples?)\b"
ALL = r"\b(?:every|all|each|any|entire(?:ly)?|whol(?:e|ly)|complete(?:ly)?|unanimous(?:ly)?)\b"
FOUR = r"\b(?:four|4)\b"
FIVE = r"\b(?:five|5)\b"
LEFT_OUT = (
    r"out[- ]of[- ]scope|non-?goals?|not (?:in|part of)\b|left out|leave out|leaves out|exclu"
    r"|\bno\b|\bnot\b|n't\b|won't|without|dropp|omit|beyond this|defer|decided against|ruled out"
    r"|reject|\bonly\b"
)


def all_of(*terms: str) -> Callable[[str], bool]:
    """A test that a passage holds every term, in any order."""
    patterns = [re.compile(term) for term in terms]
    return lambda passage: all(pattern.search(passage) for pattern in patterns)


DECISIONS: dict[str, Callable[[str], bool]] = {
    "the commands are scene bench and scene bench compare": all_of(r"\bscene bench compare\b"),
    "the bench file is scene walk's path file": all_of(
        r"\bwalk\b|walk-path|pathfile",
        r"\bfiles?\b|format|schema|pathfile",
        r"\bsame\b|reus|exten|\bplus\b|\balready\b|existing|shar(?:e|ing)|superset|\badds?\b"
        r"|\bis (?:a|the|scene)\b|build[s]? on|accepts?|as[- ]is|unchanged|spread",
    ),
    "a warm-up comes before a segment is timed": all_of(r"\bwarm(?:ed|ing|s)?[- ]?up|\bwarmup"),
    "frame time is given as mean, p95, p99 and max": all_of(
        r"\bmean|\baverage", r"p95|95th", r"p99|99th", r"\bmax|slowest|worst"
    ),
    "hitches over 33 and 50 ms are listed with their time": all_of(
        r"\b33", r"\b50\b", r"\bwhen\b|\btimes?\b|timestamp|\bwhere\b|\bat_|moment|offset|second"
    ),
    "pipeline compilations are counted": all_of(
        r"pipeline",
        r"\bcompilations?\b|\bcompiles\b|\bcount|how many|number of|(?:pipelines|got) compiled",
    ),
    "a logged error is counted and doesn't stop the bench": all_of(
        r"\berrors?\b",
        r"\bcount|tall(?:y|ied)|number of|how many|record|report",
        rf"{NOT}[^.;]*\b(?:fail|stop|abort|end|halt|kill|non-?zero)"
        r"|carr(?:y|ies) on|continu|keeps? (?:going|playing|running)|allowerrors|tolerat|surviv"
        r"|run to (?:the end|completion)|\bsucceed",
    ),
    "the project's known errors don't count": all_of(
        r"\bknown\b|knownerrors|allow-?list", r"\berrors?\b|knownerrors"
    ),
    "GPU time a driver doesn't give is reported as not measured": all_of(
        r"\bgpu\b|gpu_ms",
        r"(?:not|n't|never|un)[- ]?(?:be )?(?:measur|available|support)|\bnull\b|\bn/a\b"
        r"|unavailable|no (?:measurement|reading|value|number)|\babsent\b|\bmissing\b",
        r"\bmac(?:os|s)?\b|metal|\bdriver|\b0\b|\bzero\b|timestamp",
    ),
    "no window is presented": all_of(
        r"\bpresent(?:s|ed|ing|ation)?\b|\b(?:off|from|to) (?:the|a|any) (?:\w+ )?window|detach",
        rf"{NOT}|nothing|\boff\b|offscreen|off-screen|detach",
        r"window|viewport|vsync|\b120\b|screen|display",
    ),
    "the runs hold the whole GPU": all_of(
        r"\bgpu\b",
        r"\b(?:whole|entire|exclusive(?:ly)?|full|sole|alone)\b|nobody else|nothing else|no other"
        r"|--timed|\btimed\b",
        r"\blease|\bhold|\block|exclusive|\btak(?:e|es|ing)\b|reserv|\bdraw",
    ),
    "each run is a new Godot process": all_of(
        r"\b(?:new|own|separate|fresh|dedicated|restart(?:s|ed)?|relaunch\w*)\b"
        r"|not? shared?|never share",
        r"\bgodot\b|\bprocess|\bengine\b",
        RUNS,
    ),
    "a bench is 5 runs by default": all_of(
        FIVE, RUNS, r"\bdefault|unless|--runs|\bplayed\b|\bmedian"
    ),
    "a number is the median of the runs": all_of(r"\bmedian", RUNS),
    "compare refuses a report with fewer than 4 runs": all_of(
        rf"{FOUR}|\b(?:three|3) or fewer|\bless than {FOUR}",
        RUNS,
        r"refus|reject|at least|fewer|minimum|\bless than\b|need|requir|error|\bmin\b|<",
    ),
    "a change needs every run of one side beyond every run of the other": all_of(
        r"\bbeyond\b|outside|overlap|\babove\b|\bbelow\b|\bapart\b|disjoint|separat|clear of"
        r"|(?:slower|faster|higher|lower|greater|larger|smaller|worse|better) than|\bexceed",
        rf"{ALL}|overlap|disjoint",
        rf"{RUNS}|\branges?\b",
        r"\bsides?\b|\bother|\bbefore\b|\breports?\b|\branges\b",
    ),
    "a change needs medians further apart than either side's spread": all_of(
        r"\bmedian",
        r"spread|\brange|among themselves|within[- ]side|\bscatter|\bvar(?:y|iation|iance)|\bnoise"
        r"|max(?:imum)? ?(?:-|\u2212|minus|less) ?min|further apart than|differ among",
        r"\b(?:further|farther|more|larger|greater|wider|bigger|exceeds?|beyond|over|above)\b|>",
    ),
    "a time's change has a floor of 0.2 ms": all_of(
        r"\b0?\.2 ?(?:ms|millisecond)|\b200 ?(?:us|\u00b5s)"
    ),
    "a difference that fails the rule is called noise": all_of(
        r"\bnoise|inconclusive|can't (?:tell|distinguish)|cannot (?:tell|distinguish)",
        rf"{NOT}|within|else|otherwise|fail|short of|neither",
    ),
    "compare notes a load average that differs by over a quarter of the cores": all_of(
        r"\bload", r"quarter|25 ?%|0\.25|\u00bc|1/4", r"\bcores?\b|\bcpus?\b|processors?"
    ),
    "compare refuses two different benches": all_of(
        r"refus|reject|\berrors?\b|non-?zero|invalid|can't be compared|cannot be compared"
        r"|won't compare|\bfails?\b",
        r"resolution",
        r"differ|\bsame\b|mismatch|match|unlike|\balike|identical|\bequal|disagree",
    ),
    "another renderer or engine is noted, not refused": all_of(
        r"\brenderer|\bengine\b|godot version",
        r"\bnot(?:e|es|ed|ing)\b|\bwarn|flag|mention|\bsaid\b|\bsays?\b|allow",
        r"differ|another|mismatch|chang|\bsame\b|disagree|\bother\b",
    ),
    "a target is missed or met only when every run agrees": all_of(
        r"\btargets?\b",
        rf"{ALL}[^.;|]*{RUNS}|{RUNS}[^.;|]*{ALL}|runs (?:dis)?agree|\bunanim",
        r"\bmet\b|\bmeets?\b|\bmiss|\bpass|\bfail",
    ),
    "a target between is undecided": all_of(r"undecided|inconclusive|too close|neither met nor"),
    "a missed target leaves the exit code at 0": all_of(
        r"\bmiss|\bworse\b|\bunmet\b|\bfail(?:ed|ing|s)? (?:a |the |its )?target"
        r"|target[^.;]*\bfail",
        r"\bexit\w*(?: \w+){0,3} (?:0|zero)\b|\bsucceed|\bsuccess"
        rf"|{NOT}[^.;]*(?:non-?zero|\bfailure|\bfail the (?:command|call)|\ban error)"
        r"|non-?zero[^.;]*\b(?:only|reserved)\b|\bonly\b[^.;]*non-?zero",
    ),
    "Path3D paths are left out": all_of(r"path3d", LEFT_OUT),
    "targets per segment are left out": all_of(
        r"\btargets?\b",
        r"per[- ]segment|(?:each|every|one|a|individual|single) segment|segment'?s? (?:own|target)"
        r"|by segment|segment-level|whole bench",
        rf"{LEFT_OUT}|\bone set|single set|same (?:set|targets)|whole bench",
    ),
    "matching hitches across runs is left out": all_of(
        r"\bhitch",
        r"match|correlat|align|pair|attribut|identif|\bsame hitch|recogni|link|classif|across",
        LEFT_OUT,
    ),
    "proof: two benches of an unchanged scene compare as unchanged": all_of(
        r"\btwice\b|\btwo\b|\bboth\b|\bagain\b|back[- ]to[- ]back|second bench",
        r"unchanged|untouched|without (?:touching|changing|any change|a change)|\bsame scene"
        r"|nothing (?:has )?changed|no change|unmodified|identical",
        r"\bbench",
    ),
    "proof: a third fewer objects compares as better": all_of(
        r"\bthird\b|33 ?%|1/3|\u2153", r"\bobjects?\b|\bnodes?\b|\bmeshes\b|\binstances\b"
    ),
    "proof: a planted stall and error are both found": all_of(
        r"\bstall|\bhitch|\bblock|\bsleep|\bdelay|slow frame",
        r"\berrors?\b",
        r"\bone\b|\bsingle\b|\ba\b|\ban\b|\b1\b",
        r"script|fixture|test scene|plant|deliberate",
    ),
    "GPU time is still to be proven on Linux with a real card": all_of(
        r"\blinux\b",
        r"\bgpu\b|gpu_ms|graphics card",
        r"\bprov|verif|confirm|\bcheck|\btest|\btick|\bdone\b|\bvalidat|demonstrat|sign",
        r"\bmacs?\b|macos|real|hardware|physical|\bopen\b|\buntil\b|outstanding|\bremain|\bstill\b",
    ),
}
