#!/usr/bin/env python3
"""Inventory actual definitions/registrations/AST routes; never infer test passes.

  python3 scripts/battle_presentation_coverage.py --write
  python3 scripts/battle_presentation_coverage.py --check

Source mentions and static call-graph reachability are evidence, not execution.
Unattributed role choices remain explicit; they are not silently marked covered.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "docs/battle-presentation-coverage.json"
TEMPLATE = ROOT / "web/src/constants/skillAnimationMap.ts"
SCHEMA_VERSION = 1
# This registered basic-card implementation is not a character skill.
BUILTIN_HANDLER_ALIASES = {"angel": {"holy_shield"}}


def fail(message):
    raise ValueError(message)


def index_test_mentions(skill_ids):
    result = {sid: {"engine": [], "ui_unit": [], "browser_mock": [], "browser_real": []} for sid in skill_ids}
    paths = list((ROOT / "internal").rglob("*_test.go"))
    paths += list((ROOT / "web/src").rglob("*.spec.ts"))
    paths += list((ROOT / "web/e2e/tests").rglob("*.test.ts"))
    pattern = re.compile(r"(?<![\w])(" + "|".join(re.escape(s) for s in sorted(skill_ids, key=lambda s: (-len(s), s))) + r")(?![\w])")
    for path in sorted(paths):
        found = set()
        relative = path.relative_to(ROOT).as_posix()
        kind = "engine" if relative.startswith("internal/") else "browser_real" if ".real.test.ts" in relative else "browser_mock" if ".mock.test.ts" in relative else "ui_unit"
        for number, line in enumerate(path.read_text().splitlines(), 1):
            for match in pattern.finditer(line):
                sid = match.group(1)
                if sid not in found:
                    result[sid][kind].append({"file": relative, "line": number})
                    found.add(sid)
    return result


def function_at(functions, source):
    if not source:
        return []
    return [f for f in functions if f["ref"]["file"] == source["file"] and f["ref"]["line"] <= source["line"] <= f["end_line"]]


def reviewed_specs(catalog):
    result, role_notes = {}, {}
    for role in catalog["roles"]:
        path = ROOT / "docs/battle-presentation-skills" / (role["id"] + ".json")
        if not path.exists():
            continue
        document = json.loads(path.read_text())
        if document.get("role_id") != role["id"] or document.get("review_status") != "source_reviewed":
            fail("invalid role review: " + str(path))
        expected = {s["definition"]["id"] for s in role["skills"]}
        actual = [s["skill_id"] for s in document["skills"]]
        if set(actual) != expected or len(actual) != len(set(actual)):
            fail("role human specification must exactly cover definitions: " + role["id"])
        role_notes[role["id"]] = document.get("non_skill_choice_types", {})
        for spec in document["skills"]:
            for key in ("flow", "choice_types", "payment_and_cancel", "visibility", "source_refs"):
                if key not in spec or (key != "choice_types" and not spec[key]):
                    fail("missing human contract " + spec["skill_id"] + "/" + key)
            if len(spec["flow"]) < 2 or not all(isinstance(step, str) and len(step) > 5 for step in spec["flow"]):
                fail("human flow needs concrete ordered steps: " + spec["skill_id"])
            routed = {choice for choice, owner in role["choice_routes"].items() if owner == spec["skill_id"]}
            if not routed <= set(spec["choice_types"]):
                fail("registered choices missing from human spec " + spec["skill_id"] + ": " + str(sorted(routed - set(spec["choice_types"]))))
            for ref in spec["source_refs"]:
                file = ROOT / ref["file"]
                if not file.is_file() or not 1 <= ref["line"] <= len(file.read_text().splitlines()):
                    fail("invalid human source reference: " + str(ref))
            for test in spec.get("tested_by", []):
                if not (ROOT / test).is_file():
                    fail("missing cited test: " + test)
            result[spec["skill_id"]] = {"source": path.relative_to(ROOT).as_posix(), **spec}
    return result, role_notes


def inventory():
    env = dict(os.environ)
    env.setdefault("GOCACHE", str(Path(tempfile.gettempdir()) / "starcup-presentation-go-cache"))
    run = subprocess.run(["go", "run", "scripts/export_battle_presentation.go"], cwd=ROOT, env=env, check=True, capture_output=True, text=True)
    catalog = json.loads(run.stdout)
    common_choices = set()
    for fn in catalog.get("common_functions", []):
        common_choices.update(fn["choices"])
        common_choices.update(fn.get("cases", {}))
    human_specs, role_notes = reviewed_specs(catalog)
    template_text = TEMPLATE.read_text()
    templates = {}
    for match in re.finditer(r"^\s+([a-zA-Z_][\w]*):\s*\{([^\n]+)\}", template_text, re.M):
        skill_id, body = match.groups()
        if skill_id in templates:
            fail("duplicate animation mapping: " + skill_id)
        opening = re.search(r"opening:\s*'([^']+)'", body)
        effects = re.search(r"effects:\s*\[([^]]*)\]", body)
        motion = re.search(r"motion:\s*'([^']+)'", body)
        glyph = re.search(r"glyph:\s*'([^']+)'", body)
        if not (opening and effects and motion and glyph):
            fail("incomplete animation profile: " + skill_id)
        templates[skill_id] = {
            "opening": opening.group(1), "effects": re.findall(r"'([^']+)'", effects.group(1)),
            "motion": motion.group(1), "glyph": glyph.group(1), "rule_only": "ruleOnly: true" in body,
            "signature": "signature: true" in body,
            "source": {"file": TEMPLATE.relative_to(ROOT).as_posix(), "line": template_text.count("\n", 0, match.start()) + 1},
        }
        element = re.search(r"element:\s*'([^']+)'", body)
        if element:
            templates[skill_id]["element"] = element.group(1)
        templates[skill_id]["attack_modifier"] = bool(re.search(r"attackModifier:\s*true", body))
        cast_anchor = re.search(r"castAnchor:\s*'([^']+)'", body)
        if cast_anchor:
            templates[skill_id]["cast_anchor"] = cast_anchor.group(1)
    test_mentions = index_test_mentions({s["definition"]["id"] for r in catalog["roles"] for s in r["skills"]})
    definition_lines = {}
    for line, text in enumerate((ROOT / "internal/data/characters.go").read_text().splitlines(), 1):
        match = re.search(r'\bID:\s*"([^"]+)"', text)
        if match:
            definition_lines[match.group(1)] = line
    roles, skills, matrix, all_skill_ids = [], [], [], set()
    for role in catalog["roles"]:
        role_ids = {s["definition"]["id"] for s in role["skills"]}
        unknown_registered = set(role["registered_skills"]) - role_ids - BUILTIN_HANDLER_ALIASES.get(role["id"], set())
        if unknown_registered:
            fail(f"{role['id']} has unknown registered skills: {sorted(unknown_registered)}")
        functions = role["functions"]
        by_name = {}
        for fn in functions:
            by_name.setdefault(fn["name"], []).append(fn)
        choices = set(role["registered_choices"]) | set(role["choice_routes"])
        for fn in functions:
            choices.update(fn["choices"])
            if fn["name"] in ("BuildPrompt", "HandleChoice", "HandleMultiSelect"):
                choices.update(k for k in fn.get("cases", {}) if "_" in k)
        for flow in role["flows"]:
            choices.update(flow["choices"])
        attributed = set()
        role_records = []
        for item in role["skills"]:
            definition = item["definition"]
            sid = definition["id"]
            if sid in all_skill_ids:
                fail("duplicate definition: " + sid)
            all_skill_ids.add(sid)
            if sid not in templates:
                fail("missing animation mapping: " + sid)
            starts = function_at(functions, item["handler"]) + function_at(functions, item["checker"])
            associated_hooks = [h for h in role["hooks"] if h["skill_id"] == sid]
            for hook in associated_hooks:
                starts += function_at(functions, hook["source"])
            exact_refs = [fn for fn in functions if sid in fn["strings"]]
            # These are candidate routes. A source mention alone is explicitly
            # insufficient to certify semantic branch completeness.
            queue = starts + exact_refs
            visited, route_choices, route_functions = set(), set(), []
            while queue:
                fn = queue.pop()
                key = (fn["ref"]["file"], fn["ref"]["line"])
                if key in visited:
                    continue
                visited.add(key)
                route_functions.append(fn["ref"])
                route_choices.update(fn["choices"])
                for name in fn["calls"]:
                    queue.extend(by_name.get(name, []))
                # Follow a discovered choice through the role's actual dispatch.
                for choice in list(route_choices):
                    for dispatcher in functions:
                        if dispatcher["name"] in ("HandleChoice", "HandleMultiSelect"):
                            for name in dispatcher.get("cases", {}).get(choice, []):
                                queue.extend(by_name.get(name, []))
            associated_flows = [f for f in role["flows"] if f["id"] == sid]
            for flow in associated_flows:
                route_choices.update(flow["choices"])
            registered_skill_choices = {choice for choice, owner in role["choice_routes"].items() if owner == sid}
            route_choices.update(registered_skill_choices)
            human_spec = human_specs.get(sid)
            human_choices = set(human_spec["choice_types"]) if human_spec else set()
            if not human_choices <= choices | common_choices:
                fail("human spec cites nonexistent choice " + sid + ": " + str(sorted(human_choices - choices - common_choices)))
            route_choices &= choices
            route_choices.update(human_choices)
            attributed.update(route_choices)
            timings = definition.get("timings") or ["action_during"]
            record = {
                "role_id": role["id"], "role_name": role["name"], "skill_id": sid, "name": definition["title"],
                "definition": definition, "definition_source": {"file": "internal/data/characters.go", "line": definition_lines[sid]},
                "registration": {"handler": item["handler"], "checker": item["checker"], "hooks": associated_hooks},
                "animation": templates[sid], "human_spec": human_spec,
                "candidate_routes": {"choice_types": sorted(route_choices), "static_candidate_only_choice_types": sorted(route_choices - human_choices - registered_skill_choices), "flows": associated_flows, "functions": sorted(route_functions, key=lambda r: (r["file"], r["line"])), "registered_choice_routes": sorted(registered_skill_choices), "attribution": "registered_choice_routes and human specification are explicit; static_candidate_only_choice_types are conservative call-graph relationships, not established semantic branches"},
                "test_source_mentions": test_mentions[sid],
                "validation": {"definition_registered_and_mapped": True, "semantic_branches_reviewed": bool(human_spec), "engine_tests_executed": "not_recorded", "browser_scenarios_executed": "not_recorded", "source_mentions_are_passes": False},
            }
            skills.append(record)
            role_records.append(sid)
            for timing in timings:
                # A conservative shared-helper call graph is not a semantic
                # skill/branch specification. Retain those candidates above;
                # the primary matrix includes only explicit reviewed routes.
                for branch in ["__base__"] + sorted(registered_skill_choices | human_choices):
                    matrix.append({"key": f"{sid}|{timing}|{branch}", "role_id": role["id"], "skill_id": sid, "timing": timing, "branch": branch, "branch_attribution": "definition" if branch == "__base__" else "registered_choice_route" if branch in registered_skill_choices else "source_reviewed_spec" if branch in human_choices else "static_candidate", "design_contract": human_spec["source"] if human_spec else "docs/battle-presentation-flow-spec.md", "design_skill_id": sid, "semantic_review": "source_reviewed" if human_spec and (branch == "__base__" or branch in human_choices) else "static_candidate_not_reviewed", "runtime_validation": "not_recorded"})
        roles.append({"role_id": role["id"], "role_name": role["name"], "skill_ids": sorted(role_records), "registered_skill_ids": role["registered_skills"], "registered_choice_types": role["registered_choices"], "registered_choice_routes": role["choice_routes"], "builtin_handler_aliases": sorted(set(role["registered_skills"]) - role_ids), "all_static_choice_types": sorted(choices), "unattributed_choice_types": sorted(choices - attributed - set(role_notes.get(role["id"], {}))), "non_skill_choice_types": role_notes.get(role["id"], {}), "unattributed_hook_sources": [h for h in role["hooks"] if not h["skill_id"]], "flows": role["flows"]})
    extra = set(templates) - all_skill_ids
    if extra:
        fail("unknown animation mappings: " + ", ".join(sorted(extra)))
    if set(catalog["registered_roles"]) != {r["role_id"] for r in roles}:
        fail("character definitions and actual role registry differ")
    result = {"schema_version": SCHEMA_VERSION, "scope": "current compiled role registry; not unimplemented rulebook roles", "evidence_policy": "Static routes and test-source mentions do not prove reachability, rule correctness, execution or visual QA. Conservative shared-helper candidates stay outside the primary reviewed matrix. Unattributed branches and missing execution evidence remain explicit.", "summary": {"roles": len(roles), "skills": len(skills), "animation_mappings": len(templates), "skill_timing_branch_records": len(matrix), "static_candidate_skill_timing_relationships": sum(len(s["candidate_routes"]["static_candidate_only_choice_types"]) * len(s["definition"].get("timings") or ["action_during"]) for s in skills), "static_choice_types": sum(len(r["all_static_choice_types"]) for r in roles), "unattributed_role_choices": sum(len(r["unattributed_choice_types"]) for r in roles), "semantically_reviewed_skills": len(human_specs), "runtime_pass_rate": None}, "roles": roles, "skills": sorted(skills, key=lambda s: s["skill_id"]), "matrix": sorted(matrix, key=lambda row: row["key"])}
    validate(result)
    return result


def validate(result):
    skills = result["skills"]
    ids = {s["skill_id"] for s in skills}
    if len(ids) != len(skills):
        fail("duplicate skill inventory row")
    matrix_keys = [row["key"] for row in result["matrix"]]
    if len(matrix_keys) != len(set(matrix_keys)):
        fail("duplicate skill/timing/branch matrix row")
    for skill in skills:
        sid = skill["skill_id"]
        for timing in skill["definition"].get("timings") or ["action_during"]:
            if f"{sid}|{timing}|__base__" not in matrix_keys:
                fail("missing declared timing path: " + sid + " / " + timing)
        if skill["validation"]["source_mentions_are_passes"]:
            fail("test-source mentions must not be counted as passing execution")
        if not skill["animation"]["opening"] or not set(skill["animation"]["effects"]) <= {"strike", "heal", "status", "resource", "form", "global"}:
            fail("invalid animation contract for " + sid)
        for ref in [skill["definition_source"], skill["animation"]["source"]] + skill["candidate_routes"]["functions"]:
            file = ROOT / ref["file"]
            if not file.is_file() or not 1 <= ref["line"] <= len(file.read_text().splitlines()):
                fail("invalid evidence reference: " + str(ref))
    for row in result["matrix"]:
        if row["skill_id"] not in ids:
            fail("orphan matrix row: " + row["key"])


def browser_evidence(path, scope):
    raw = json.loads(Path(path).read_text())
    tests = []
    def walk(suites):
        for suite in suites:
            for spec in suite.get("specs", []):
                for test in spec.get("tests", []):
                    tests.append({"file": spec.get("file"), "line": spec.get("line"), "title": spec["title"], "status": test.get("status"), "attempt_results": [result.get("status") for result in test.get("results", [])]})
            walk(suite.get("suites", []))
    walk(raw.get("suites", []))
    return {"report_sha256": hashlib.sha256(Path(path).read_bytes()).hexdigest(), "cases": tests, "stats": raw.get("stats", {}), "scope": scope}


def export_execution(profile, browser_results=None, mock_browser_results=None):
    env = dict(os.environ)
    env.setdefault("GOCACHE", str(Path(tempfile.gettempdir()) / "starcup-presentation-go-cache"))
    raw = subprocess.run(["go", "run", "scripts/export_battle_presentation.go"], cwd=ROOT, env=env, check=True, capture_output=True, text=True)
    catalog = json.loads(raw.stdout)
    blocks = {}
    for line in Path(profile).read_text().splitlines()[1:]:
        match = re.match(r"(.+):(\d+)\.(\d+),(\d+)\.(\d+) (\d+) (\d+)$", line)
        if not match:
            fail("invalid go coverprofile line: " + line)
        file, start, _, end, _, statements, count = match.groups()
        file = file.removeprefix("starcup-engine/") if hasattr(file, "removeprefix") else file.replace("starcup-engine/", "", 1)
        blocks.setdefault(file, []).append({"start_line": int(start), "end_line": int(end), "statements": int(statements), "count": int(count)})
    inventory_data = json.loads(DEST.read_text())
    rows, skill_entries = [], []
    for role in inventory_data["roles"]:
        source_role = next(r for r in catalog["roles"] if r["id"] == role["role_id"])
        functions = source_role["functions"] + catalog.get("common_functions", [])
        for choice in role["all_static_choice_types"]:
            candidates, bodies = [], []
            for fn in functions:
                for body in fn.get("case_bodies", {}).get(choice, []):
                    source = body["source"]
                    bodies.append({"source": source, "end_line": body["end_line"], "function": fn["name"], "shared_case_values": body["shared_values"]})
                    executed = [b for b in blocks.get(source["file"], []) if source["line"] <= b["start_line"] <= body["end_line"] and b["count"] > 0]
                    if executed:
                        candidates.append({"source": source, "end_line": body["end_line"], "function": fn["name"], "shared_case_values": body["shared_values"], "executed_blocks": executed[:3], "kind": "prompt_builder_body" if "Prompt" in fn["name"] else "choice_case_body"})
            references = [fn["ref"] for fn in functions if choice in fn["strings"] or choice in fn["choices"]]
            manual_note = role.get("non_skill_choice_types", {}).get(choice)
            classification = "source_reviewed_legacy_or_shared_identifier" if manual_note else "dispatch_case_present" if bodies else "identifier_without_independent_dispatch_case"
            rows.append({"role_id": role["role_id"], "choice_type": choice, "line_execution_observed": bool(candidates), "handler_case_line_execution_observed": any(c["kind"] == "choice_case_body" for c in candidates), "evidence": candidates, "dispatch_bodies": bodies, "source_references": references, "route_classification": classification, "semantic_branch_passed": "not_inferred", "browser_passed": "not_inferred", "non_skill_classification": manual_note})
        for skill in [s for s in inventory_data["skills"] if s["role_id"] == role["role_id"]]:
            entries = [("handler", skill["registration"]["handler"]), ("checker", skill["registration"]["checker"])]
            entries += [("hook:" + hook["timing"], hook["source"]) for hook in skill["registration"]["hooks"]]
            for kind, source in entries:
                if not source:
                    continue
                matched = function_at(functions, source)
                evidence = []
                for fn in matched:
                    executed = [block for block in blocks.get(fn["ref"]["file"], []) if fn["ref"]["line"] <= block["start_line"] <= fn["end_line"] and block["count"] > 0]
                    if executed:
                        evidence.append({"source": fn["ref"], "end_line": fn["end_line"], "executed_blocks": executed[:3]})
                skill_entries.append({"role_id": role["role_id"], "skill_id": skill["skill_id"], "entry_kind": kind, "source": source, "line_execution_observed": bool(evidence), "evidence": evidence, "all_conditions_tested": "not_inferred"})
    report = {"schema_version": 2, "evidence_policy": "A positive Go coverage block inside a case/function body proves line execution only. Shared case bodies do not prove every label. Identifier counts include legacy/shared registrations and are not counts of reachable branches. Neither assertion quality nor full browser coverage is inferred.", "go_coverprofile_sha256": hashlib.sha256(Path(profile).read_bytes()).hexdigest(), "source_inventory_sha256": hashlib.sha256(DEST.read_bytes()).hexdigest(), "summary": {"static_role_choice_types": len(rows), "choice_bodies_with_line_execution": sum(r["line_execution_observed"] for r in rows), "handler_choice_bodies_with_line_execution": sum(r["handler_case_line_execution_observed"] for r in rows), "not_observed": sum(not r["line_execution_observed"] for r in rows), "unobserved_with_dispatch_body": sum(not r["line_execution_observed"] and bool(r["dispatch_bodies"]) for r in rows), "unobserved_without_independent_dispatch_body": sum(not r["line_execution_observed"] and not r["dispatch_bodies"] for r in rows), "handler_checker_hook_entries": len(skill_entries), "handler_checker_hook_entries_with_line_execution": sum(r["line_execution_observed"] for r in skill_entries), "runtime_pass_rate": None}, "choices": rows, "skill_entry_points": skill_entries}
    report["summary"]["unobserved_dispatch_bodies_without_source_reviewed_explanation"] = sum(not r["line_execution_observed"] and bool(r["dispatch_bodies"]) and not r["non_skill_classification"] for r in rows)
    if browser_results:
        scope = "real backend only; listed cases, no per-skill or full branch pass rate inferred"
        groups = [browser_evidence(path, scope) for path in browser_results]
        if len(groups) == 1:
            report["browser"] = groups[0]
        else:
            cases = [case for group in groups for case in group["cases"]]
            identities = {(case["file"], case["title"]) for case in cases}
            if len(identities) != len(cases):
                fail("real reports overlap; import independent cases, not retries")
            report["browser"] = {"scope": scope, "cases": cases,
                                 "stats": {key: sum(group["stats"].get(key, 0) for group in groups)
                                           for key in ("expected", "unexpected", "skipped", "flaky", "duration")},
                                 "runs": [{"report_sha256": group["report_sha256"], "stats": group["stats"]} for group in groups]}
    if mock_browser_results:
        groups = [browser_evidence(path, "mock protocol/UI only; not engine or rule execution evidence") for path in mock_browser_results]
        case_keys = [(case["file"], case["line"], case["title"]) for group in groups for case in group["cases"]]
        if len(case_keys) != len(set(case_keys)):
            fail("mock reports overlap; import disjoint final groups, not diagnostic retries")
        report["mock_browser"] = {"scope": "separate mock protocol/UI regression; excluded from engine evidence and real browser results", "summary": {key: sum(group["stats"].get(key, 0) for group in groups) for key in ("expected", "unexpected", "skipped", "flaky")}, "groups": groups}
    target = ROOT / "docs/battle-presentation-execution.json"
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(report["summary"], ensure_ascii=False))
    print("execution evidence written: " + str(target.relative_to(ROOT)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="regenerate the checked-in inventory")
    parser.add_argument("--check", action="store_true", help="fail if definitions/registry/templates/evidence differ from the checked-in inventory")
    parser.add_argument("--engine-cover-profile", help="import actual executed Go line evidence into a separate report")
    parser.add_argument("--browser-results", nargs="+", help="optional disjoint real Playwright JSON runs; imported by listed case")
    parser.add_argument("--mock-browser-results", nargs="+", help="optional disjoint final mock Playwright JSON groups; recorded separately from real engine results")
    args = parser.parse_args()
    try:
        if args.engine_cover_profile:
            export_execution(args.engine_cover_profile, args.browser_results, args.mock_browser_results)
            return 0
        result = inventory()
        if args.check and any(skill["human_spec"] is None for skill in result["skills"]):
            fail("missing per-skill source-reviewed human specifications: " + str([s["skill_id"] for s in result["skills"] if s["human_spec"] is None]))
        serialized = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
        if args.write:
            DEST.write_text(serialized)
        elif not DEST.exists() or DEST.read_text() != serialized:
            fail("inventory is missing or stale; run python3 scripts/battle_presentation_coverage.py --write")
        print(json.dumps(result["summary"], ensure_ascii=False))
        print("PASS: definitions, actual registrations, animation mappings and declared timing records agree; no execution pass rate is inferred.")
    except (ValueError, subprocess.CalledProcessError) as error:
        print("FAIL: " + str(error), file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError):
            print(error.stderr, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
