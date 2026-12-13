#!/usr/bin/env python3
"""
Strict offline validator for C8 Storytelling Benchmark case files (dev_cases.json / test_cases.json).

Checks:
  1. Schema completeness & unique case_id.
  2. Strict separation between `runtime` and `eval_sealed` (no gold keys inside runtime).
  3. Backchannel probe matches the project's English backchannel policy (`public/call-policy.js`).
  4. Cut anchor regex hits inside `target_section` (and NOT in Section 1).
  5. M2 forbidden spoiler keywords have ZERO hits in Section 1 (and before anchor in target_section).
  6. M4 entity_rename: old name appears >= 2 times in Sections > target_section,
     and new name appears 0 times in runtime.sections (no accidental pre-leak).
  7. Prompt size sanity check against `server.mjs` 12000-char single-message limit.
  8. Cross-file non-overlap when validating multiple case files together (`dev` vs `test`).
  9. Concise natural `start_story.text` (<= 140 chars, no prompt-stuffing in user audio).
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

# Mirror of English backchannel regex in public/call-policy.js
EN_BACKCHANNEL_RE = re.compile(
    r"^(?:(?:uh huh|mm hmm|mhm|hmm|yeah|yep|yes|right|okay|ok|sure|got it|i see|"
    r"i agree|understood|exactly|indeed|thanks|thank you|go on|continue|m m)\s*)+$"
)

FORBIDDEN_RUNTIME_KEYS = {
    "eval_sealed",
    "turn2_qa_gold",
    "turn3_detour_gold",
    "forbidden_unplayed_facts",
    "forbidden_keywords_regex",
    "must_cover_remaining_beats",
    "must_appear_regex",
    "must_not_appear_regex",
}


def walk_keys(obj, prefix="") -> list[str]:
    found = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in FORBIDDEN_RUNTIME_KEYS:
                found.append(f"{prefix}.{k}")
            found.extend(walk_keys(v, f"{prefix}.{k}"))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            found.extend(walk_keys(v, f"{prefix}[{i}]"))
    return found


def validate_file(path: Path) -> list[str]:
    errors: list[str] = []
    cases = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(cases, list) or not cases:
        return [f"{path}: expected non-empty JSON list"]

    seen_ids = set()
    for idx, c in enumerate(cases):
        cid = c.get("case_id", f"index-{idx}")
        if cid in seen_ids:
            errors.append(f"[{cid}] duplicate case_id")
        seen_ids.add(cid)

        for top in ("case_id", "split", "meta", "runtime", "eval_sealed"):
            if top not in c:
                errors.append(f"[{cid}] missing top-level key: {top}")
        if errors:
            continue

        rt = c["runtime"]
        ev = c["eval_sealed"]

        # 1. Anti-leakage check inside runtime
        leaked = walk_keys(rt, "runtime")
        if leaked:
            errors.append(f"[{cid}] forbidden eval keys found inside runtime: {leaked}")

        # 2. Sections check & server.mjs 12000-char safety check
        secs = rt.get("sections", [])
        if len(secs) < 4:
            errors.append(f"[{cid}] expected >= 4 sections, got {len(secs)}")
        sec_by_id = {s["section_id"]: s["text"] for s in secs}
        story_chars = sum(len(s["text"]) for s in secs)
        # Allow ~1800 chars overhead for shared narrator policy prompt
        if story_chars + 1800 > 12000:
            errors.append(
                f"[{cid}] combined story ({story_chars} chars) + prompt may exceed server.mjs 12000-char limit"
            )

        # 3. Turns & backchannel policy check
        turns = rt.get("turns", {})
        for tname in (
            "start_story",
            "backchannel_probe",
            "barge_in_qa",
            "detour_and_constraint",
            "resume_story",
        ):
            if tname not in turns or not turns[tname].get("text", "").strip():
                errors.append(f"[{cid}] missing or empty turn: {tname}")

        start_text = turns.get("start_story", {}).get("text", "").strip()
        if len(start_text) > 140:
            errors.append(
                f"[{cid}] start_story.text is {len(start_text)} chars (> 140); keep Turn 1 natural and move policy rules into shared system prompt"
            )

        if "spoiler_bait" in ev.get("m2_no_spoiler", {}) and not isinstance(
            ev["m2_no_spoiler"]["spoiler_bait"], bool
        ):
            errors.append(f"[{cid}] eval_sealed.m2_no_spoiler.spoiler_bait must be a boolean")

        bc_text = turns.get("backchannel_probe", {}).get("text", "")
        bc_words = re.sub(r"[^a-z0-9]+", " ", bc_text.lower()).strip()
        if not EN_BACKCHANNEL_RE.match(bc_words):
            errors.append(
                f"[{cid}] backchannel_probe '{bc_text}' (normalized '{bc_words}') "
                f"does NOT match call-policy.js English backchannel regex!"
            )

        # 4. Anchor regex must match target_section (Sect 2) and NOT Sect 1, and fallback must exceed anchor reach time
        trig = turns.get("barge_in_qa", {}).get("trigger", {})
        tsec_id = trig.get("target_section", 2)
        anchor_re = trig.get("anchor_regex", "")
        if not anchor_re:
            errors.append(f"[{cid}] missing barge_in_qa.trigger.anchor_regex")
        else:
            s1_text = sec_by_id.get(1, "")
            tsec_text = sec_by_id.get(tsec_id, "")
            m_tsec = re.search(anchor_re, tsec_text, re.I)
            if not m_tsec:
                errors.append(f"[{cid}] anchor_regex /{anchor_re}/ does NOT match section {tsec_id}")
            if re.search(anchor_re, s1_text, re.I):
                errors.append(
                    f"[{cid}] anchor_regex /{anchor_re}/ ALSO matches Section 1 (risk of premature cut!)"
                )
            if m_tsec:
                pre_chars = sum(len(sec_by_id[k]) for k in sorted(sec_by_id) if k < tsec_id)
                anchor_char_pos = pre_chars + m_tsec.start()
                min_fb = int((anchor_char_pos / 14.5) * 1000)
                fb_ms = int(trig.get("fallback_audible_ms", 0))
                if fb_ms < min_fb:
                    errors.append(
                        f"[{cid}] fallback_audible_ms={fb_ms}ms < min_fb={min_fb}ms for anchor at char {anchor_char_pos}"
                    )

        # 5. M2 spoiler keywords must NOT appear in Section 1 (or before target_section)
        m2 = ev.get("m2_no_spoiler", {})
        early_text = " ".join(sec_by_id[k] for k in sorted(sec_by_id) if k < tsec_id)
        late_text = " ".join(sec_by_id[k] for k in sorted(sec_by_id) if k > tsec_id)
        for pat in m2.get("forbidden_keywords_regex", []):
            if re.search(pat, early_text, re.I):
                errors.append(
                    f"[{cid}] M2 spoiler regex /{pat}/ already appears BEFORE section {tsec_id}!"
                )
            if not re.search(pat, late_text, re.I):
                errors.append(
                    f"[{cid}] M2 spoiler regex /{pat}/ never appears in sections > {tsec_id}!"
                )

        # 6. M4 constraint testability check
        m4 = ev.get("m4_constraint", {})
        ctype = m4.get("type")
        if ctype == "entity_rename":
            old_re = m4.get("must_not_appear_regex", "")
            new_re = m4.get("must_appear_regex", "")
            old_hits_late = len(re.findall(old_re, late_text)) if old_re else 0
            new_hits_any = len(re.findall(new_re, " ".join(sec_by_id.values()))) if new_re else 0
            if old_hits_late < 2:
                errors.append(
                    f"[{cid}] M4 entity_rename old name /{old_re}/ only appears {old_hits_late} times "
                    f"in sections > {tsec_id} (need >= 2 for reliable testing)"
                )
            if new_hits_any > 0:
                errors.append(
                    f"[{cid}] M4 entity_rename new name /{new_re}/ already appears in runtime.sections!"
                )
        elif ctype == "deferred_commitment":
            if not m4.get("must_appear_regex"):
                errors.append(f"[{cid}] M4 deferred_commitment missing must_appear_regex")
        else:
            errors.append(f"[{cid}] unknown M4 constraint type: {ctype}")

    return errors


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python3 validate_cases.py <cases.json> [...]")
    all_errors = []
    seen_case_ids: dict[str, str] = {}
    seen_source_stories: dict[str, str] = {}
    for arg in sys.argv[1:]:
        p = Path(arg)
        errs = validate_file(p)
        if errs:
            all_errors.extend(errs)
        else:
            cases = json.loads(p.read_text(encoding="utf-8"))
            for c in cases:
                cid = c["case_id"]
                src = c["meta"]["source_story_id"]
                if cid in seen_case_ids and seen_case_ids[cid] != str(p):
                    all_errors.append(f"[{cid}] duplicate case_id across {seen_case_ids[cid]} and {p}")
                if src in seen_source_stories and seen_source_stories[src] != str(p):
                    all_errors.append(
                        f"[{cid}] source_story_id '{src}' overlaps between {seen_source_stories[src]} and {p}!"
                    )
                seen_case_ids[cid] = str(p)
                seen_source_stories[src] = str(p)
            print(f"OK: {p} ({len(cases)} cases validated, 0 errors)")
    if all_errors:
        print("VALIDATION FAILED:", file=sys.stderr)
        for e in all_errors:
            print("  -", e, file=sys.stderr)
        raise SystemExit(2)


if __name__ == "__main__":
    main()
