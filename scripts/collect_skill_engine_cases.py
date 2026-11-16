"""Export actual public casts observed in passing, focused Go gameplay tests.

STARCUP_TRACE_SKILL_TESTS=1 go test -count=1 -json ./internal/engine/... ./internal/server > /tmp/skill-cases.jsonl
python3 scripts/collect_skill_engine_cases.py /tmp/skill-cases.jsonl docs/design/battle-presentation/skill-engine-cases.json
"""
import argparse
import json
from collections import defaultdict
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stream", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    catalog = Path(__file__).resolve().parents[1] / "docs/battle-presentation-coverage.json"
    implemented = {r["skill_id"] for r in json.loads(catalog.read_text())["skills"]}
    observed, passed, cases = defaultdict(list), set(), defaultdict(list)
    for line in args.stream.open():
        e = json.loads(line)
        key = (e.get("Package"), e.get("Test"))
        if e["Action"] == "fail":
            raise ValueError(f"failed Go test: {key}")
        if e["Action"] == "pass":
            passed.add(key)
        if key[1] and e.get("Output", "").startswith(("STARCUP_SCENARIO_SKILL ", "STARCUP_SCENARIO_FLOW ")):
            observed[key].append(json.loads(e["Output"].split(" ", 1)[1]))
    for (pkg, test), rows in sorted(observed.items()):
        if (pkg, test) not in passed or (pkg, None) not in passed:
            raise ValueError(f"incomplete Go test: {pkg} {test}")
        for row in rows:
            sid = row.pop("skill")
            if sid not in implemented:  # Synthetic one-off skills in narrative tests.
                continue
            case = {**row, "package": pkg, "test": test}
            if case not in cases[sid]:
                cases[sid].append(case)
    if not cases:
        raise ValueError("no observed public casts; run the opt-in go test command in this script's help")
    args.out.write_text(json.dumps({"method": "Public events observed along real gameplay commands/turns/resolution, checked activations in role regressions, or real room flow nodes asserted after a gameplay command. Only passing Go tests count. These are conditioned scenarios, not whole matches or browser tests.", "skills": dict(sorted(cases.items()))}, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(cases)} skills with observations in passing focused engine tests")


if __name__ == "__main__":
    main()
