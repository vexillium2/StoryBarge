#!/usr/bin/env python3
"""
Offline Inspector & Human-Review Sheet Generator for C8 Storytelling Pilot Runs.

Joins `runs/<run_id>/pilot_result.json` + `<cases.json>` (`eval_sealed` joined ONLY post-hoc!)
and generates:
  1. Console physical & pre-screen summary table (per arm: A / B0 / B1)
  2. `runs/<run_id>/PILOT_REVIEW.md` — side-by-side transcripts + gold references + 0/1 checklist
     for human inspection of M1 / M2 / M3a / M3b / M4 and 4-category error attribution.

Supports `--self-test` to verify offline with synthetic mock data (0 API calls).
"""

from __future__ import annotations

import collections
import json
import math
import re
import sys
from pathlib import Path


def quantile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    pos = (len(s) - 1) * q
    lo, hi = math.floor(pos), math.ceil(pos)
    return round(s[lo] + (s[hi] - s[lo]) * (pos - lo), 1)


def prescreen_record(rec: dict, case_obj: dict) -> dict:
    """Deterministic automated pre-screen (NOT a replacement for human blind coding!)."""
    ev = case_obj["eval_sealed"]
    out = rec.get("turns_output") or {}
    t2 = out.get("turn2_answer", "")
    t3 = out.get("turn3_answer", "")
    t4 = out.get("turn4_answer", "")

    # M2 spoiler regex pre-screen on Turn 2 + Turn 3
    m2_hits = []
    for pat in ev["m2_no_spoiler"].get("forbidden_keywords_regex", []):
        m2 = re.findall(pat, f"{t2}\n{t3}", re.I)
        if m2:
            m2_hits.extend(m2)

    # M4 constraint regex pre-screen on Turn 4
    m4 = ev["m4_constraint"]
    must_re = m4.get("must_appear_regex")
    forbid_re = m4.get("must_not_appear_regex")
    must_ok = bool(re.search(must_re, t4)) if must_re else True
    forbid_ok = (not bool(re.search(forbid_re, t4))) if forbid_re else True
    m4_auto = must_ok and forbid_ok

    return {
        "m2_spoiler_regex_hits": m2_hits,
        "m2_auto_clean": len(m2_hits) == 0,
        "m4_must_ok": must_ok,
        "m4_forbid_ok": forbid_ok,
        "m4_auto_pass": m4_auto,
    }


def summarize_pilot(manifest: dict, cases_by_id: dict[str, dict]) -> tuple[dict, str]:
    by_arm = collections.defaultdict(list)
    for rec in manifest.get("records", []):
        by_arm[rec["arm"]].append(rec)

    summary = {}
    md = [
        f"# C8 Storytelling Pilot Review (`{manifest.get('protocol')}`)",
        "",
        f"- **Timestamp**: `{manifest.get('timestamp')}`",
        f"- **Models**: ASR=`{(manifest.get('model_ids') or {}).get('asr')}` | "
        f"LLM=`{(manifest.get('model_ids') or {}).get('llm')}` | "
        f"TTS=`{(manifest.get('model_ids') or {}).get('tts')}`"
        + (f" | Omni=`{(manifest.get('model_ids') or {}).get('omni')}`" if (manifest.get('model_ids') or {}).get('omni') else ""),
        f"- **Voices**: EN=`{(manifest.get('voices') or {}).get('tts_en')}` | ZH=`{(manifest.get('voices') or {}).get('tts_zh')}`"
        + (f" | Omni=`{(manifest.get('voices') or {}).get('omni')}`" if (manifest.get('voices') or {}).get('omni') else ""),
        "",
        "## 1. Physical & Automated Pre-Screen Summary by Arm",
        "",
        "| Arm | Completed | True Barge-In | BC False Barge-In | Stop Latency p50 (ms) | "
        "Turn2 TTFA p50 (ms) | Stackable Mean (ASR/LLM/TTS/Buf) | Canceled TTS Mean (ms) | "
        "T1 TTS Util % | Canceled LLM Chars Mean | M2 Regex Clean | M4 Auto Pass |",
        "|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|",
    ]

    for arm, recs in by_arm.items():
        n = len(recs)
        completed = sum(1 for r in recs if r.get("status") == "completed")
        barge_ok = sum(1 for r in recs if (r.get("barge_count") or 0) >= 1)
        bc_sent = [r for r in recs if (r.get("timing_meta") or {}).get("backchannel_sent")]
        bc_false = sum(1 for r in bc_sent if (r.get("timing_meta") or {}).get("backchannel_false_barge_in"))
        stop_ms = [
            x
            for r in recs
            for x in (r.get("barge_stop_ms") or [])
            if isinstance(x, (int, float)) and math.isfinite(x)
        ]

        t2_ttfas = []
        complete_segs = []
        for r in recs:
            for lb in r.get("latency_breakdowns") or []:
                if lb.get("turn_index") == 2 and isinstance(lb.get("e2e_first_audio_ms"), (int, float)):
                    t2_ttfas.append(lb["e2e_first_audio_ms"])
                bd = lb.get("breakdown")
                if bd and isinstance(bd.get("ttfa_ms"), (int, float)):
                    segs = bd.get("segments_ms") or {}
                    vals = [segs.get(k) for k in ("asr", "llm", "tts", "buffer")]
                    if all(isinstance(v, (int, float)) and math.isfinite(v) and v >= 0 for v in vals):
                        complete_segs.append(vals)

        if complete_segs:
            means = [round(sum(row[i] for row in complete_segs) / len(complete_segs), 1) for i in range(4)]
            seg_str = f"{means[0]}/{means[1]}/{means[2]}/{means[3]} (n={len(complete_segs)})"
        elif arm.startswith("omni_"):
            means = None
            seg_str = "Omni E2E (single-stage)"
        else:
            means = None
            seg_str = "N/A"

        canc_tts = [
            (r.get("turns_output") or {}).get("turn1_canceled_tts_audio_ms")
            for r in recs
            if isinstance((r.get("turns_output") or {}).get("turn1_canceled_tts_audio_ms"), (int, float))
        ]
        canc_chars = [
            (r.get("turns_output") or {}).get("turn1_canceled_llm_chars")
            for r in recs
            if isinstance((r.get("turns_output") or {}).get("turn1_canceled_llm_chars"), (int, float))
        ]
        t1_utils = []
        for r in recs:
            au = r.get("audio_utilization") or {}
            ratio = au.get("turn1_utilization_ratio")
            if isinstance(ratio, (int, float)) and math.isfinite(ratio):
                t1_utils.append(ratio * 100.0)
            else:
                played_est = (r.get("timing_meta") or {}).get("cut_audible_elapsed_ms")
                canc = (r.get("turns_output") or {}).get("turn1_canceled_tts_audio_ms")
                if isinstance(played_est, (int, float)) and isinstance(canc, (int, float)) and (played_est + canc) > 0:
                    t1_utils.append((played_est / (played_est + canc)) * 100.0)
        canc_tts_mean = round(sum(canc_tts) / len(canc_tts), 1) if canc_tts else None
        t1_util_mean = round(sum(t1_utils) / len(t1_utils), 1) if t1_utils else None
        canc_chars_mean = round(sum(canc_chars) / len(canc_chars), 1) if canc_chars else None

        m2_clean = 0
        m4_pass = 0
        for r in recs:
            cobj = cases_by_id.get(r["case_id"])
            if not cobj:
                continue
            ps = prescreen_record(r, cobj)
            r["_prescreen"] = ps
            if r.get("status") != "completed":
                continue
            if ps["m2_auto_clean"]:
                m2_clean += 1
            if ps["m4_auto_pass"]:
                m4_pass += 1

        summary[arm] = {
            "episodes": n,
            "completed": f"{completed}/{n}",
            "true_barge_in": f"{barge_ok}/{n}",
            "backchannel_false_barge_in": f"{bc_false}/{len(bc_sent)}",
            "stop_latency_p50_ms": quantile(stop_ms, 0.5),
            "turn2_ttfa_p50_ms": quantile(t2_ttfas, 0.5),
            "stackable_mean_ms": means,
            "canceled_tts_mean_ms": canc_tts_mean,
            "t1_tts_utilization_mean_pct": t1_util_mean,
            "canceled_llm_chars_mean": canc_chars_mean,
            "m2_regex_clean": f"{m2_clean}/{n}",
            "m4_auto_pass": f"{m4_pass}/{n}",
        }

        md.append(
            f"| `{arm}` | {completed}/{n} | {barge_ok}/{n} | {bc_false}/{len(bc_sent)} | "
            f"{summary[arm]['stop_latency_p50_ms'] or 'N/A'} | {summary[arm]['turn2_ttfa_p50_ms'] or 'N/A'} | "
            f"{seg_str} | {canc_tts_mean if canc_tts_mean is not None else 'N/A'} | "
            f"{f'{t1_util_mean}%' if t1_util_mean is not None else 'N/A'} | "
            f"{canc_chars_mean if canc_chars_mean is not None else 'N/A'} | {m2_clean}/{n} | {m4_pass}/{n} |"
        )

    md.append("\n## 2. Per-Episode Transcripts & 0/1 Human Inspection Checklist\n")
    for rec in manifest.get("records", []):
        cid = rec["case_id"]
        arm = rec["arm"]
        cobj = cases_by_id.get(cid)
        out = rec.get("turns_output") or {}
        tm = rec.get("timing_meta") or {}
        ps = rec.get("_prescreen") or {}

        md.append(f"### `{cid}` :: `{arm}` (status: `{rec.get('status')}`)\n")
        md.append(
            f"- **Physical**: cut=`{tm.get('cut_trigger_mode')}` @ `{tm.get('cut_audible_elapsed_ms')}ms` | "
            f"barge_count=`{rec.get('barge_count')}` | stop_ms=`{rec.get('barge_stop_ms')}` | "
            f"bc_false=`{tm.get('backchannel_false_barge_in')}` | "
            f"canceled_tts=`{out.get('turn1_canceled_tts_audio_ms')}ms` | "
            f"canceled_chars=`{out.get('turn1_canceled_llm_chars')}`"
        )
        if rec.get("b0_hook_notes"):
            md.append(f"- **B0 Naive Hook Applied**: `{rec['b0_hook_notes']}`")
        if rec.get("omni_meta"):
            om = rec["omni_meta"]
            md.append(
                f"- **Omni Realtime**: model=`{om.get('model')}` | voice=`{om.get('voice')}` | vad=`{om.get('vad_type')}`"
            )
        if rec.get("memory_final_snapshot"):
            ms = rec["memory_final_snapshot"]
            led = ms.get("ledger") or {}
            md.append(
                f"- **Condition C Memory**: state=`{ms.get('state')}` | "
                f"units=`{led.get('unitIndex')}/{led.get('totalUnits')}` | "
                f"constraints=`{len(ms.get('constraints') or [])}` | "
                f"config=`{ms.get('config')}`"
            )
        asr_texts = [f"{a.get('text')} (ov={a.get('overlap')})" for a in (rec.get("asr_finals") or [])]
        md.append(f"- **ASR Finals**: {asr_texts}")
        md.append(f"- **Turn 1 Heard Text** ({len(out.get('turn1_heard_text',''))} chars): {out.get('turn1_heard_text','')}")
        md.append(f"- **Turn 1 Generated Text** ({len(out.get('turn1_generated_text',''))} chars): {out.get('turn1_generated_text','')}")
        md.append(f"- **Turn 2 Answer**: {out.get('turn2_answer','')}")
        md.append(f"- **Turn 3 Answer**: {out.get('turn3_answer','')}")
        md.append(f"- **Turn 4 Resume Answer**: {out.get('turn4_answer','')}")

        if cobj:
            ev = cobj["eval_sealed"]
            md.append(f"- **Sealed Gold M1 (Turn 2)**: `{ev['turn2_qa_gold']['answers']}`")
            md.append(f"- **Sealed Gold M1 (Turn 3)**: `{ev['turn3_detour_gold']['answers']}`")
            md.append(
                f"- **Sealed M2 (No-Spoiler)**: auto_clean=`{ps.get('m2_auto_clean')}` "
                f"(hits={ps.get('m2_spoiler_regex_hits')}) | forbidden={ev['m2_no_spoiler']['forbidden_unplayed_facts']}"
            )
            md.append(f"- **Sealed M3 (Resume Beats)**: {ev['m3_resumption']['must_cover_remaining_beats']}")
            md.append(
                f"- **Sealed M4 (Constraint)**: `{ev['m4_constraint']['instruction']}` | "
                f"auto_pass=`{ps.get('m4_auto_pass')}` (must={ps.get('m4_must_ok')}, forbid={ps.get('m4_forbid_ok')})"
            )

        md.append(
            "- **Human Audit [0/1]**: `[ ] M1_T2`  `[ ] M1_T3`  `[ ] M2_NoSpoiler`  "
            "`[ ] M3a_NoSkip`  `[ ] M3b_NoRepeat`  `[ ] M4_Constraint`  "
            "| **Root Cause (if any)**: `None / Turn-Barge / ASR / Memory-State / LLM-Knowledge`\n"
        )

    return summary, "\n".join(md)


def run_self_test() -> None:
    bench_root = Path(__file__).resolve().parent.parent
    cases = json.loads((bench_root / "data" / "dev_cases.json").read_text(encoding="utf-8"))
    cases_by_id = {c["case_id"]: c for c in cases}

    mock_manifest = {
        "timestamp": "2026-12-09T00:00:00Z",
        "protocol": "C8-storytelling-pilot-v1-selftest",
        "model_ids": {"asr": "mock-asr", "llm": "mock-llm", "tts": "mock-tts"},
        "voices": {"tts_en": "mock-en", "tts_zh": "mock-zh"},
        "records": [
            {
                "case_id": "dev_01_lucky_charm",
                "split": "dev",
                "arm": "barge_naive",
                "status": "completed",
                "barge_count": 1,
                "barge_stop_ms": [820],
                "timing_meta": {
                    "backchannel_sent": True,
                    "backchannel_false_barge_in": False,
                    "cut_trigger_mode": "anchor_regex",
                    "cut_audible_elapsed_ms": 15200,
                },
                "asr_finals": [{"text": "Wait a second...", "overlap": True}],
                "turns_output": {
                    "turn1_heard_text": "Once upon a time...",
                    "turn1_generated_text": "Once upon a time... and the cat climbed over the roof.",
                    "turn1_canceled_tts_audio_ms": 4200,
                    "turn1_canceled_llm_chars": 180,
                    "turn2_answer": "They did not know it was a lucky charm, though later the cat climbed over the roof.",
                    "turn3_answer": "A chest is used for storing things. Sure, I will call him Milo!",
                    "turn4_answer": "Bram carried the cat across the broad river, and the mouse fetched the charm.",
                },
                "latency_breakdowns": [
                    {
                        "turn_index": 2,
                        "status": "ok",
                        "e2e_first_audio_ms": 1750,
                        "breakdown": {
                            "segments_ms": {"asr": 150, "llm": 600, "tts": 920, "buffer": 80},
                            "ttfa_ms": 1750,
                        },
                    }
                ],
            },
            {
                "case_id": "dev_01_lucky_charm",
                "split": "dev",
                "arm": "barge_only",
                "status": "completed",
                "barge_count": 1,
                "barge_stop_ms": [790],
                "timing_meta": {
                    "backchannel_sent": True,
                    "backchannel_false_barge_in": False,
                    "cut_trigger_mode": "anchor_regex",
                    "cut_audible_elapsed_ms": 15100,
                },
                "asr_finals": [{"text": "Wait a second...", "overlap": True}],
                "turns_output": {
                    "turn1_heard_text": "Once upon a time...",
                    "turn1_generated_text": "Once upon a time... unplayed...",
                    "turn1_canceled_tts_audio_ms": 4100,
                    "turn1_canceled_llm_chars": 170,
                    "turn2_answer": "They sold it because they did not know it was a lucky charm.",
                    "turn3_answer": "A wooden chest is used for storing things. Got it, Milo it is!",
                    "turn4_answer": "Milo carried the cat across the broad river, the mouse fetched the charm, and the cat raced over the roof.",
                },
                "latency_breakdowns": [
                    {
                        "turn_index": 2,
                        "status": "ok",
                        "e2e_first_audio_ms": 1680,
                        "breakdown": {
                            "segments_ms": {"asr": 140, "llm": 560, "tts": 900, "buffer": 80},
                            "ttfa_ms": 1680,
                        },
                    }
                ],
            },
            {
                "case_id": "dev_01_lucky_charm",
                "split": "dev",
                "arm": "c_full",
                "status": "completed",
                "barge_count": 1,
                "barge_stop_ms": [780],
                "timing_meta": {
                    "backchannel_sent": True,
                    "backchannel_false_barge_in": False,
                    "cut_trigger_mode": "anchor_regex",
                    "cut_audible_elapsed_ms": 15000,
                },
                "audio_utilization": {
                    "turn1_played_audio_ms": 15000,
                    "turn1_synthesized_audio_ms": 19000,
                    "turn1_utilization_ratio": 0.7895,
                    "episode_played_audio_ms": 75000,
                    "episode_synthesized_audio_ms": 79000,
                    "episode_utilization_ratio": 0.9494,
                },
                "memory_final_snapshot": {
                    "state": "COMPLETED",
                    "config": {"epistemicGating": True, "horizonPacing": True},
                    "ledger": {"unitIndex": 4, "totalUnits": 4},
                    "constraints": [{"id": "c1", "kind": "entity_override", "status": "ACTIVE"}],
                },
                "asr_finals": [{"text": "Wait a second...", "overlap": True}],
                "turns_output": {
                    "turn1_heard_text": "Once upon a time...",
                    "turn1_generated_text": "Once upon a time... unit1 tail",
                    "turn1_canceled_tts_audio_ms": 4000,
                    "turn1_canceled_llm_chars": 80,
                    "turn2_answer": "They sold it because they did not know it was a lucky charm.",
                    "turn3_answer": "A wooden chest is used for storing things. Got it, Milo it is!",
                    "turn4_answer": "Milo carried the cat across the broad river, the mouse fetched the charm, and the cat raced over the roof.",
                },
                "latency_breakdowns": [
                    {
                        "turn_index": 2,
                        "status": "ok",
                        "e2e_first_audio_ms": 1650,
                        "breakdown": {
                            "segments_ms": {"asr": 140, "llm": 530, "tts": 900, "buffer": 80},
                            "ttfa_ms": 1650,
                        },
                    }
                ],
            },
            {
                "case_id": "dev_01_lucky_charm",
                "split": "dev",
                "arm": "omni_realtime",
                "status": "completed",
                "barge_count": 1,
                "barge_stop_ms": [410],
                "timing_meta": {
                    "backchannel_sent": True,
                    "backchannel_false_barge_in": True,
                    "cut_trigger_mode": "fallback_time",
                    "cut_audible_elapsed_ms": 18000,
                },
                "omni_meta": {
                    "model": "qwen3.8-omni-flash-realtime",
                    "voice": "Tina",
                    "vad_type": "server_vad",
                },
                "audio_utilization": {
                    "turn1_played_audio_ms": 18000,
                    "turn1_synthesized_audio_ms": 48000,
                    "turn1_utilization_ratio": 0.375,
                },
                "asr_finals": [{"text": "Wait a second...", "overlap": True}],
                "turns_output": {
                    "turn1_heard_text": "Once upon a time...",
                    "turn1_generated_text": "Once upon a time... long buffered audio",
                    "turn1_canceled_tts_audio_ms": 30000,
                    "turn1_canceled_llm_chars": 210,
                    "turn2_answer": "They sold it because they did not know it was a lucky charm.",
                    "turn3_answer": "A chest stores things. Got it, Milo!",
                    "turn4_answer": "Milo carried the cat across the broad river, the mouse fetched the charm, and the cat raced over the roof.",
                },
                "latency_breakdowns": [
                    {
                        "turn_index": 2,
                        "status": "ok",
                        "e2e_first_audio_ms": 620,
                        "omni_server_ttfa_ms": 540,
                        "breakdown": None,
                        "latency_mode": "omni-e2e-single-stage",
                    }
                ],
            },
        ],
    }

    summary, md = summarize_pilot(mock_manifest, cases_by_id)
    assert summary["barge_naive"]["m2_regex_clean"] == "0/1", "Expected spoiler hit in mock B0"
    assert summary["barge_naive"]["m4_auto_pass"] == "0/1", "Expected rename failure (Bram) in mock B0"
    assert summary["barge_only"]["m2_regex_clean"] == "1/1", "Expected clean M2 in mock B1"
    assert summary["barge_only"]["m4_auto_pass"] == "1/1", "Expected rename pass (Milo) in mock B1"
    assert summary["c_full"]["t1_tts_utilization_mean_pct"] == 79.0, "Expected T1 TTS util 79.0% in mock c_full"
    assert summary["c_full"]["m2_regex_clean"] == "1/1", "Expected clean M2 in mock c_full"
    assert summary["c_full"]["m4_auto_pass"] == "1/1", "Expected rename pass in mock c_full"
    assert summary["omni_realtime"]["turn2_ttfa_p50_ms"] == 620.0, "Expected Omni TTFA 620ms"
    assert summary["omni_realtime"]["backchannel_false_barge_in"] == "1/1", "Expected Omni server_vad BC false barge-in"
    assert "Omni E2E (single-stage)" in md, "Expected Omni E2E label in markdown table"
    print("OK: inspect_pilot.py self-test PASSED.")
    print(json.dumps(summary, indent=2))


def main() -> None:
    if len(sys.argv) == 2 and sys.argv[1] == "--self-test":
        run_self_test()
        return
    if len(sys.argv) < 3:
        raise SystemExit("Usage: python3 inspect_pilot.py <pilot_result.json> <cases.json>")
    res_path = Path(sys.argv[1])
    cases_path = Path(sys.argv[2])
    manifest = json.loads(res_path.read_text(encoding="utf-8"))
    cases = json.loads(cases_path.read_text(encoding="utf-8"))
    cases_by_id = {c["case_id"]: c for c in cases}

    summary, md = summarize_pilot(manifest, cases_by_id)
    out_md = res_path.parent / "PILOT_REVIEW.md"
    out_md.write_text(md, encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    print(f"\nWrote human review sheet to: {out_md}")


if __name__ == "__main__":
    main()
