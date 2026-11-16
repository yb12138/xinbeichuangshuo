"""Merge per-skill Chromium frames, persistent rules and live plays from Playwright reports."""
import argparse
import base64
import collections
import json
from pathlib import Path


def evidence(suite):
    for nested in suite.get("suites", []):
        yield from evidence(nested)
    for spec in suite.get("specs", []):
        for test in spec["tests"]:
            result = test["results"][-1]
            for attachment in result.get("attachments", []):
                if attachment["name"] not in {"skill-visual-evidence", "persistent-skill-evidence", "live-cast-evidence"}:
                    continue
                if result["status"] != "passed":
                    raise ValueError(f"failed browser evidence: {spec['title']}")
                rows = json.loads(base64.b64decode(attachment["body"]))
                for row in rows:
                    yield {**row, "kind": attachment["name"], "test": spec["file"] + " · " + spec["title"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", nargs="+", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    catalogue = json.loads((Path(__file__).resolve().parents[1] / "docs/battle-presentation-coverage.json").read_text())
    registered = {row["skill_id"]: row for row in catalogue["skills"]}
    collected = collections.defaultdict(dict)
    passed_browser_cases = 0
    for path in args.reports:
        report = json.loads(path.read_text())
        if report.get("errors") or report["stats"]["unexpected"] or report["stats"]["flaky"]:
            raise ValueError(f"report contains errors or unstable results: {path}")
        passed_browser_cases += report["stats"]["expected"]
        for suite in report["suites"]:
            for row in evidence(suite):
                key = row["id"]
                kind = row.pop("kind")
                if kind in collected[key]:
                    raise ValueError(f"duplicate skill evidence: {key}/{kind}")
                collected[key][kind] = row
    rows = {}
    for key, evidence_by_kind in collected.items():
        record = evidence_by_kind.pop("skill-visual-evidence", None)
        if record is None:
            record = evidence_by_kind.pop("persistent-skill-evidence")
        for kind, extra in evidence_by_kind.items():
            field = {"live-cast-evidence": "liveCast", "persistent-skill-evidence": "persistent"}[kind]
            record[field] = {k: v for k, v in extra.items() if k != "id"}
        rows[key] = {"name": registered[key]["name"], "role": registered[key]["role_id"], **record}
    if set(rows) != set(registered):
        raise ValueError(f"missing skill evidence: {sorted(set(registered) - set(rows))}")
    result = {
        "schema": 1,
        "engine_samples": "docs/design/battle-presentation/skill-engine-samples.json",
        "passed_browser_cases": passed_browser_cases,
        "method": {
            "engine_declaration_sample": "Chromium rendered a live-format timeline projection of an observed engine declaration with its actual caster, targets and lineup.",
            "protocol_fixture": "Chromium rendered a constructed public declaration. Combat activation and legal targets were not tested by this case.",
            "live_engine_browser": "Chromium used the normal WebSocket client in a real Go room to observe a rule or complete the interaction.",
        },
        "counts": dict(collections.Counter(row["source"] for row in rows.values())),
        "complementary_checks": {
            "live_cast": sorted(key for key, row in rows.items() if "liveCast" in row),
            "persistent_and_animated": sorted(key for key, row in rows.items() if "persistent" in row),
        },
        "skills": [rows[key] for key in sorted(rows)],
    }
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
