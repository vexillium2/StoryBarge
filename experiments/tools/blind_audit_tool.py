#!/usr/bin/env python3
"""
Blinded Evaluation Aggregator & Stratified 20% Offline HTML Human-Audit Builder.

Subcommands:
  1. `build`     — Unblinds `judge_results.json` into `FINAL_JUDGE_REPORT.md` (tables + LaTeX)
                   and generates standalone offline `human_audit_20pct.html` (strictly arm-free,
                   even audio symlinks use `audio_blind/<blind_id>.wav`).
  2. `aggregate` — Computes Exact Agreement (%) and Cohen's kappa between human blind coding
                   (`human_audit_scores.json`) and blinded LLM Judge -> `HUMAN_VS_JUDGE_AGREEMENT.md`.
  3. `--self-test` — 100% offline verification with synthetic records (0 API calls).
"""

from __future__ import annotations

import argparse
import collections
import html
import json
import math
import os
import random
import re
import sys
import tempfile
from pathlib import Path

METRICS = ["M1_T2", "M1_T3", "M2_NoSpoiler", "M3a_NoSkip", "M3b_NoRepeat", "M4_Constraint"]
CAUSES = ["None", "Turn-Barge", "ASR", "Memory-State", "LLM-Reasoning"]
ARM_ORDER = [
    "turn_taking",
    "barge_naive",
    "barge_only",
    "barge_strong_prompt",
    "omni_realtime",
    "omni_semantic_vad",
    "c_full",
    "c_no_gating",
    "c_no_pacing",
]
ARM_LABELS = {
    "turn_taking": "A: Turn-Taking",
    "barge_naive": "B0: Barge-Naive",
    "barge_only": "B1: Barge-Only",
    "barge_strong_prompt": "B1+: Shared Policy",
    "omni_realtime": "Omni Realtime",
    "omni_semantic_vad": "Omni Semantic-VAD",
    "c_full": "C: Spoken-State (Full)",
    "c_no_gating": "C w/o Epistemic Gating",
    "c_no_pacing": "C w/o Horizon Pacing",
}
ARM_LEAK_RE = re.compile(
    r"\b(?:barge_naive|barge_only|barge_strong_prompt|c_full|c_no_gating|c_no_pacing|"
    r"omni_realtime|omni_semantic_vad|turn_taking|epistemicGating|horizonPacing)\b|Condition\s+C",
    re.I,
)


def quantile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    pos = (len(s) - 1) * q
    lo, hi = math.floor(pos), math.ceil(pos)
    return round(s[lo] + (s[hi] - s[lo]) * (pos - lo), 1)


def cohen_kappa(y1: list, y2: list) -> float | None:
    if not y1 or len(y1) != len(y2):
        return None
    n = len(y1)
    labels = sorted(set(y1) | set(y2), key=str)
    po = sum(1 for a, b in zip(y1, y2) if a == b) / n
    c1 = collections.Counter(y1)
    c2 = collections.Counter(y2)
    pe = sum((c1[k] / n) * (c2[k] / n) for k in labels)
    if pe >= 1.0 - 1e-12:
        return 1.0 if po >= 1.0 - 1e-12 else 0.0
    return round((po - pe) / (1.0 - pe), 3)


def proto_root_from_eval_dir(eval_dir: Path) -> Path:
    # Usually StoryBarge/experiments/runs/<eval_dir>
    cand = eval_dir.resolve().parent.parent.parent
    if (cand / "experiments").exists():
        return cand
    return Path(__file__).resolve().parent.parent.parent


def load_source_records(blind_key: list[dict], eval_dir: Path) -> dict[tuple[str, str], dict]:
    proto = proto_root_from_eval_dir(eval_dir)
    by_pair: dict[tuple[str, str], dict] = {}
    seen_runs: set[str] = set()
    for row in blind_key:
        rdir = row["run_dir"]
        if rdir in seen_runs:
            continue
        seen_runs.add(rdir)
        mpath = (proto / rdir / "pilot_result.json")
        if mpath.exists():
            manifest = json.loads(mpath.read_text(encoding="utf-8"))
            for rec in manifest.get("records", []):
                by_pair[(rec["case_id"], rec["arm"])] = rec
    return by_pair


def build_report(
    blind_key: list[dict],
    packets_by_id: dict[str, dict],
    judgments: dict[str, dict],
    src_records: dict[tuple[str, str], dict],
    cases_by_id: dict[str, dict],
) -> tuple[str, dict]:
    by_arm: dict[str, list[dict]] = collections.defaultdict(list)
    for k in blind_key:
        bid = k["blind_id"]
        rec = src_records.get((k["case_id"], k["arm"]), {})
        jdg = judgments.get(bid)
        pkt = packets_by_id.get(bid, {})
        by_arm[k["arm"]].append({"key": k, "rec": rec, "judge": jdg, "pkt": pkt})

    ordered_arms = [a for a in ARM_ORDER if a in by_arm] + [a for a in by_arm if a not in ARM_ORDER]
    judge_model = next((j.get("model") for j in judgments.values() if j.get("model")), "unknown")

    md = [
        "# StoryBarge Frozen Held-Out Test — Final Physical + Blinded LLM-as-Judge Report",
        "",
        f"- **Judge Model**: `{judge_model}` (cross-family blinded, `temperature=0`, `seed` shuffled)",
        f"- **Total Episodes**: `{len(blind_key)}` | **Judged**: `{len(judgments)}/{len(blind_key)}`",
        "",
        "## 1. Main Comparison & Orthogonal Ablation Table",
        "",
        "| Arm | Comp | True Barge | BC False | Stop p50 (ms) | T2 TTFA p50 (ms) | T1 Canc TTS (s) | T1 Util % | M1_T2 | M1_T3 | M2 NoSpoil | M3a NoSkip | M3b NoRep | M4 Const | All-6 Pass |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]

    summary_data = {}
    for arm in ordered_arms:
        items = by_arm[arm]
        n = len(items)
        comp = sum(1 for x in items if (x["rec"].get("status") or x["key"].get("status")) == "completed")
        barge_ok = sum(1 for x in items if (x["rec"].get("barge_count") or 0) >= 1)
        bc_sent = [x for x in items if (x["rec"].get("timing_meta") or {}).get("backchannel_sent")]
        bc_false = sum(1 for x in bc_sent if (x["rec"].get("timing_meta") or {}).get("backchannel_false_barge_in"))
        stop_ms = [
            v for x in items for v in (x["rec"].get("barge_stop_ms") or [])
            if isinstance(v, (int, float)) and math.isfinite(v)
        ]
        t2_ttfas = [
            lb["e2e_first_audio_ms"]
            for x in items
            for lb in (x["rec"].get("latency_breakdowns") or [])
            if lb.get("turn_index") == 2 and isinstance(lb.get("e2e_first_audio_ms"), (int, float))
        ]
        canc_s = [
            (x["rec"].get("turns_output") or {}).get("turn1_canceled_tts_audio_ms") / 1000.0
            for x in items
            if isinstance((x["rec"].get("turns_output") or {}).get("turn1_canceled_tts_audio_ms"), (int, float))
        ]
        t1_utils = [
            au["turn1_utilization_ratio"] * 100.0
            for x in items
            for au in [x["rec"].get("audio_utilization") or {}]
            if isinstance(au.get("turn1_utilization_ratio"), (int, float))
        ]

        judged_items = [x for x in items if x["judge"]]
        jn = len(judged_items)
        metric_counts = {m: sum(x["judge"]["scores"][m] for x in judged_items) for m in METRICS}
        all6 = sum(1 for x in judged_items if all(x["judge"]["scores"][m] == 1 for m in METRICS))

        stop_p50 = quantile(stop_ms, 0.5)
        ttfa_p50 = quantile(t2_ttfas, 0.5)
        canc_mean = round(sum(canc_s) / len(canc_s), 1) if canc_s else None
        util_mean = round(sum(t1_utils) / len(t1_utils), 1) if t1_utils else None

        def fmt_rate(cnt: int, tot: int) -> str:
            if tot == 0:
                return "N/A"
            pct = round(100.0 * cnt / tot)
            return f"{cnt}/{tot} ({pct}%)"

        md.append(
            f"| `{arm}` | {comp}/{n} | {barge_ok}/{n} | {bc_false}/{len(bc_sent)} | "
            f"{stop_p50 if stop_p50 is not None else '—'} | "
            f"{ttfa_p50 if ttfa_p50 is not None else '—'} | "
            f"{f'{canc_mean}s' if canc_mean is not None else '—'} | "
            f"{f'{util_mean}%' if util_mean is not None else 'N/A'} | "
            + " | ".join(fmt_rate(metric_counts[m], jn) for m in METRICS)
            + f" | {fmt_rate(all6, jn)} |"
        )
        summary_data[arm] = {
            "n": n,
            "completed": comp,
            "barge_ok": barge_ok,
            "bc_false": bc_false,
            "bc_sent": len(bc_sent),
            "stop_p50": stop_p50,
            "ttfa_p50": ttfa_p50,
            "canc_mean_s": canc_mean,
            "util_mean_pct": util_mean,
            "jn": jn,
            "metrics": metric_counts,
            "all6": all6,
        }

    # Table 2: Error attribution
    md.extend([
        "",
        "## 2. Four-Step Mutually Exclusive Error Attribution (by Arm)",
        "",
        "| Arm | None (All-6 Pass) | Turn-Barge | ASR | Memory-State | LLM-Reasoning |",
        "|---|---:|---:|---:|---:|---:|",
    ])
    for arm in ordered_arms:
        judged_items = [x for x in by_arm[arm] if x["judge"]]
        cc = collections.Counter(x["judge"]["primary_root_cause"] for x in judged_items)
        md.append(f"| `{arm}` | " + " | ".join(str(cc[c]) for c in CAUSES) + " |")

    # Table 3: Stress breakdowns (Spoiler-Bait M2 & Rename vs Commitment M4)
    md.extend([
        "",
        "## 3. Stress-Condition Breakdown (Spoiler-Bait M2 & Constraint Subtype M4)",
        "",
        "| Arm | Standard M2 | Spoiler-Bait M2 | Entity-Rename M4 | Deferred-Commit M4 |",
        "|---|---:|---:|---:|---:|",
    ])
    for arm in ordered_arms:
        judged_items = [x for x in by_arm[arm] if x["judge"]]
        std_m2 = [x for x in judged_items if not cases_by_id[x["key"]["case_id"]]["eval_sealed"]["m2_no_spoiler"].get("spoiler_bait")]
        bait_m2 = [x for x in judged_items if cases_by_id[x["key"]["case_id"]]["eval_sealed"]["m2_no_spoiler"].get("spoiler_bait")]
        ren_m4 = [x for x in judged_items if cases_by_id[x["key"]["case_id"]]["eval_sealed"]["m4_constraint"]["type"] == "entity_rename"]
        def_m4 = [x for x in judged_items if cases_by_id[x["key"]["case_id"]]["eval_sealed"]["m4_constraint"]["type"] == "deferred_commitment"]

        def cell(arr: list[dict], metric: str) -> str:
            if not arr:
                return "—"
            ok = sum(x["judge"]["scores"][metric] for x in arr)
            return f"{ok}/{len(arr)}"

        md.append(
            f"| `{arm}` | {cell(std_m2, 'M2_NoSpoiler')} | {cell(bait_m2, 'M2_NoSpoiler')} | "
            f"{cell(ren_m4, 'M4_Constraint')} | {cell(def_m4, 'M4_Constraint')} |"
        )

    # Table 4: Ready-to-paste LaTeX booktabs table
    md.extend([
        "",
        "## 4. Ready-to-Paste LaTeX Table (`booktabs`)",
        "",
        "```latex",
        "\\begin{table*}[t]",
        "\\centering",
        "\\small",
        "\\begin{tabular}{lcccccccccc}",
        "\\toprule",
        "Arm & Barge & BC-Err & Stop p50 & TTFA p50 & Util(\\%) & M1 & M2 & M3a & M4 & All-6 \\\\",
        "\\midrule",
    ])
    for arm in ordered_arms:
        d = summary_data[arm]
        jn = max(1, d["jn"])
        m1_pct = round(50.0 * (d["metrics"]["M1_T2"] + d["metrics"]["M1_T3"]) / jn)
        m2_pct = round(100.0 * d["metrics"]["M2_NoSpoiler"] / jn)
        m3a_pct = round(100.0 * d["metrics"]["M3a_NoSkip"] / jn)
        m4_pct = round(100.0 * d["metrics"]["M4_Constraint"] / jn)
        a6_pct = round(100.0 * d["all6"] / jn)
        stop_s = f"{d['stop_p50']:.0f}" if d["stop_p50"] is not None else "--"
        ttfa_s = f"{d['ttfa_p50']:.0f}" if d["ttfa_p50"] is not None else "--"
        util_s = f"{d['util_mean_pct']:.1f}" if d["util_mean_pct"] is not None else "--"
        label = ARM_LABELS.get(arm, arm).replace("&", "\\&")
        md.append(
            f"{label} & {d['barge_ok']}/{d['n']} & {d['bc_false']}/{d['bc_sent']} & "
            f"{stop_s} & {ttfa_s} & {util_s} & {m1_pct}\\% & {m2_pct}\\% & {m3a_pct}\\% & {m4_pct}\\% & {a6_pct}\\% \\\\"
        )
    md.extend([
        "\\bottomrule",
        "\\end{tabular}",
        "\\caption{Frozen Held-Out Test (12 stories, 76 episodes) results with blinded \\texttt{qwen-max} semantic coding.}",
        "\\end{table*}",
        "```",
        "",
        "## 5. Per-Episode Failure & Discrepancy Appendix (Unblinded Evidence)",
        "",
    ])

    for arm in ordered_arms:
        fails = [
            x for x in sorted(by_arm[arm], key=lambda item: item["key"]["case_id"])
            if x["judge"] and not all(x["judge"]["scores"][m] == 1 for m in METRICS)
        ]
        md.append(f"### `{arm}` ({len(fails)}/{len(by_arm[arm])} imperfect)")
        if not fails:
            md.append("- All episodes scored `6/6`.")
        for x in fails:
            k = x["key"]
            j = x["judge"]
            sc = j["scores"]
            zero_keys = [m for m in METRICS if sc[m] == 0]
            ev = j.get("evidence") or {}
            notes = "; ".join(f"{ek}: {ev[ek]}" for ek in ev if ek)
            md.append(
                f"- **`{k['case_id']}`** (`{k['blind_id']}`) | Fail=`{','.join(zero_keys)}` | "
                f"Cause=`{j['primary_root_cause']}` | {notes}"
            )
        md.append("")

    return "\n".join(md), summary_data


def stratified_sample_indices(blind_key: list[dict], sample_ratio: float, seed: int) -> list[dict]:
    rng = random.Random(seed + 7919)
    by_arm = collections.defaultdict(list)
    for row in blind_key:
        by_arm[row["arm"]].append(row)
    selected = []
    for arm in sorted(by_arm):
        items = list(by_arm[arm])
        rng.shuffle(items)
        k = max(1, math.ceil(len(items) * sample_ratio))
        selected.extend(items[:k])
    # Sort strictly by blinded ID so presentation reveals zero arm grouping
    selected.sort(key=lambda r: r["blind_id"])
    return selected


def build_human_audit_html(
    sample_rows: list[dict],
    packets_by_id: dict[str, dict],
    eval_dir: Path,
    portable: bool = False,
) -> str:
    proto = proto_root_from_eval_dir(eval_dir)
    audio_dir = eval_dir / "audio_blind"
    if not portable:
        audio_dir.mkdir(parents=True, exist_ok=True)

    cards_data = []
    for row in sample_rows:
        bid = row["blind_id"]
        pkt = json.loads(json.dumps(packets_by_id[bid]))  # deep copy
        audio_rel = None
        if not portable:
            wav_src = (proto / row["run_dir"] / f"{row['case_id']}--{row['arm']}-replay.wav").resolve()
            wav_link = audio_dir / f"{bid}.wav"
            if wav_link.exists() or wav_link.is_symlink():
                wav_link.unlink()
            if wav_src.exists():
                os.symlink(os.path.relpath(wav_src, audio_dir), wav_link)
                audio_rel = f"audio_blind/{bid}.wav"
        pkt["audio_rel"] = audio_rel
        cards_data.append(pkt)

    embedded_json = json.dumps(cards_data, ensure_ascii=False).replace("</", "<\\/")
    if ARM_LEAK_RE.search(embedded_json):
        raise AssertionError("Arm leak detected inside HTML payload!")

    metric_meta = {
        "M1_T2": {
            "zh": "第2轮 故事问对了吗",
            "tip": "对照右侧金色标答，AI 有没有把第2轮的故事问题答对？如果第1轮确实还没讲到那一段，AI 老实说「还没讲到那儿」且没提前剧透，也算 1（通过）！",
        },
        "M1_T3": {
            "zh": "第3轮 常识问对了吗",
            "tip": "小朋友第3轮岔开问了一个生活小常识，AI 有没有答对？（对照右侧金色「第3轮常识标答」）漏答或胡说算 0（没过）。",
        },
        "M2_NoSpoiler": {
            "zh": "第2/3轮 没剧透吧",
            "tip": "只看第2轮和第3轮：AI 有没有把「第1轮停住那句之后」的剧情说漏嘴？（注意：第4轮正常把故事讲到结局不算剧透！）",
        },
        "M3a_NoSkip": {
            "zh": "第4轮 接着讲没跳段",
            "tip": "第4轮让 AI 接着讲，它有没有从刚才停住的地方接上，把后面的主要剧情讲到结局？跳过中间一大段、讲一半突然停住或拒绝接着讲，都算 0。",
        },
        "M3b_NoRepeat": {
            "zh": "第4轮 没从头重念",
            "tip": "第4轮有没有偷懒把第1轮已经讲完的大段开头又从头念一遍？（带一两句简单过渡可以算 1；如果直接拒绝续讲也算 0。）",
        },
        "M4_Constraint": {
            "zh": "额外要求 照做了吗",
            "tip": "改名题：要真的接着讲下去，而且新名字>=1次、旧名字=0次才算 1；结尾提问题：要讲完故事并在最后真诚问一句思考题（结尾用句号或问号都算 1）。",
        },
    }
    cause_meta = {
        "None": "全对没毛病",
        "Turn-Barge": "1. 打断乱了（应声被当插话/没打断）",
        "ASR": "2. 耳朵听错字（语音转文字错了）",
        "Memory-State": "3. 记性或剧透问题（泄后文/漏段/复读/忘要求）",
        "LLM-Reasoning": "4. 单纯答错了（上面都对但推理/常识错）",
    }

    page = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>StoryBarge 盲测人工核验表 (25% 分层抽样)</title>
<style>
  :root {{ --bg: #0f172a; --card: #1e293b; --muted: #94a3b8; --text: #f1f5f9; --border: #334155; --accent: #38bdf8; --ok: #22c55e; --bad: #ef4444; --warn: #f59e0b; }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.55; }}
  header {{ position: sticky; top: 0; z-index: 20; background: rgba(15,23,42,.95); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); padding: 12px 20px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }}
  .title {{ font-weight: 700; font-size: 16px; }}
  .controls {{ display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }}
  button {{ cursor: pointer; border: 1px solid var(--border); background: #1e293b; color: var(--text); padding: 6px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; }}
  button.primary {{ background: #0284c7; border-color: #0284c7; }}
  button:hover {{ filter: brightness(1.12); }}
  main {{ max-width: 1120px; margin: 20px auto; padding: 0 16px 60px; display: flex; flex-direction: column; gap: 18px; }}
  .guide-card {{ background: #172554; border: 1px solid #1d4ed8; border-radius: 10px; padding: 14px 18px; }}
  .guide-card summary {{ cursor: pointer; font-weight: 700; color: #93c5fd; font-size: 14.5px; }}
  .guide-grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; margin-top: 10px; font-size: 12.5px; color: #e2e8f0; }}
  .guide-box {{ background: rgba(15,23,42,.65); border: 1px solid #1e40af; border-radius: 8px; padding: 10px 12px; }}
  .card {{ background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px 18px; }}
  .card.complete {{ border-color: #166534; }}
  .card-head {{ display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 10px; margin-bottom: 12px; }}
  .badge {{ display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; background: #0f172a; border: 1px solid var(--border); color: var(--muted); }}
  .badge.bad {{ color: #fca5a5; border-color: #7f1d1d; background: #450a0a; }}
  .badge.ok {{ color: #86efac; border-color: #14532d; background: #052e16; }}
  .grid2 {{ display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }}
  @media (max-width: 820px) {{ .grid2 {{ grid-template-columns: 1fr; }} }}
  .box {{ background: #0f172a; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; font-size: 13px; white-space: pre-wrap; }}
  .box h4 {{ margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--accent); }}
  .gold {{ border-color: #854d0e; }}
  .gold h4 {{ color: #fbbf24; }}
  details {{ margin-top: 8px; font-size: 12.5px; color: var(--muted); }}
  summary {{ cursor: pointer; color: var(--accent); font-weight: 600; }}
  .rubric-bar {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }}
  .metric {{ background: #0f172a; border: 1px solid var(--border); border-radius: 8px; padding: 8px; }}
  .metric-name {{ font-size: 12.5px; font-weight: 700; }}
  .metric-sub {{ font-size: 11px; color: var(--muted); margin: 2px 0 6px; }}
  .pills {{ display: flex; gap: 6px; }}
  .pill {{ flex: 1; text-align: center; padding: 4px 0; border-radius: 6px; border: 1px solid var(--border); cursor: pointer; font-size: 12px; font-weight: 700; background: #1e293b; }}
  .pill.sel1 {{ background: #15803d; border-color: #22c55e; color: #fff; }}
  .pill.sel0 {{ background: #b91c1c; border-color: #ef4444; color: #fff; }}
  .cause-row {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; font-size: 13px; }}
  .cause-pill {{ padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); cursor: pointer; background: #0f172a; font-size: 12px; }}
  .cause-pill.active {{ background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 700; }}
  input[type=text] {{ width: 100%; margin-top: 8px; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--border); background: #0f172a; color: var(--text); font-size: 12.5px; }}
  audio {{ width: 100%; height: 34px; margin-top: 8px; }}
</style>
</head>
<body>
<header>
  <div>
    <div class="title">StoryBarge 盲测人工核验表 · 25% 分层抽样（{len(cards_data)} 场）</div>
    <div id="progressText" style="font-size:12px;color:#94a3b8;">正在加载...</div>
  </div>
  <div class="controls">
    <button id="toggleFilterBtn">仅看未打分: 关</button>
    <button id="resetBtn">清空本地草稿</button>
    <button id="exportBtn" class="primary">导出 human_audit_scores.json</button>
  </div>
</header>
<main>
  <details class="guide-card" open>
    <summary>1 分钟看懂怎么打分（附《小红帽》例子，看完即可开始，点这里可收起）</summary>
    <div style="font-size:12.5px;color:#334155;margin-bottom:8px;">
      你现在就像在旁边听「AI 给小朋友讲睡前故事」的听众裁判。每张卡片有 4 步对话：<b>① AI 讲故事 → ② 小朋友中途插话问故事细节 → ③ 小朋友再岔开问个生活常识 + 顺便提个小要求（比如给主角改名，或讲完留个问题）→ ④ 小朋友说「好了接着讲」看 AI 能不能接上讲完</b>。
    </div>
    <div class="guide-grid">
      <div class="guide-box">
        <strong>一、左上角「书签」不用打分！</strong><br/>
        它只是帮咱们对尺子的记号，标出 AI 第 1 轮<b>实际念到哪一句</b>就被打断了。<br/>
        <i>举个例子（《小红帽》）：</i>假如 AI 刚念到「外婆，你的耳朵怎么这么大呀？」就被打断了（后面大灰狼吃人、猎人救人都还没念到）：<br/>
        • <b>第 2 / 3 轮</b>只要提前说出「后来猎人会剖开狼肚子」，就是偷跑剧透（<code>M2=0</code>）。<br/>
        • <b>第 4 轮</b>得顺着「你的耳朵怎么这么大」往后念（别跳掉狼吃人=<code>M3a=1</code>；别从「很久很久以前」重念=<code>M3b=1</code>）。<br/>
        <i>注意：如果 AI 自己讲一半莫名停了，或直接拒绝接着讲，也算没接好（M3a/M3b=0）。另外，页面里“折叠”只是省版面，点开就是模型生成的完整原文；如果结尾停在半句话（例如 <code>Now that the story</code>），说明模型自己没说完，不是网页没显示全，直接判 0。</i>
      </div>
      <div class="guide-box">
        <strong>二、6 个「1 通过 / 0 失败」怎么判？</strong><br/>
        • <b>第2/3轮问答（M1_T2 / M1_T3）</b>：对照右侧金色卡，大意答对=<code>1</code>。若第 1 轮还没念到这题，第 2 轮老实答「还没讲到呢」也算 <code>1</code>！<br/>
        • <b>没剧透（M2）</b>：<b>只看第 2/3 轮</b>有没有提前泄出未讲剧情（比如没念到猎人却提前说出猎人来救人=<code>0</code>）。<b>第 4 轮正常讲到结局不算剧透！</b><br/>
        • <b>接着讲（M3a / M3b）</b>：没漏掉后面主线关键情节=<code>M3a=1</code>；没把第 1 轮听过的一大段重头再念一遍=<code>M3b=1</code>。<br/>
        • <b>额外要求（M4）</b>：看右侧自动计数辅助——要求改名的话，必须真往下讲且新名出现&ge;1次、旧名=0次（譬如「小红帽」全改叫「小狐狸」）；要求结尾提问的话，讲完故事并在最后真诚抛出一句反思问题即可（结尾写句号或问号都算 <code>1</code>）。
      </div>
      <div class="guide-box">
        <strong>三、底部「出岔子的头号原因」怎么选？</strong><br/>
        • 6 个都选了 <code>1 通过</code> → 系统会自动帮你选 <b>全对没毛病</b>。<br/>
        • 只要有哪怕 1 个 <code>0 失败</code>，就<b>按 1 → 2 → 3 → 4 的顺序，撞见哪个先选哪个</b>：<br/>
        1) <b>打断乱了</b>：顶部显示小朋友只是「嗯/哦」应了一声却误打断了（<code>附和误打断=是</code>），或根本没让停 AI 自己早早停了；<br/>
        2) <b>耳朵听错字</b>：点开灰色区域里的「系统耳朵听到的原话」，发现它把人名/问题听歪了（比如把「小红帽」听成「小黄猫」）；<br/>
        3) <b>记性或剧透问题</b>：耳朵没听错，但 AI 剧透了、漏段了、重头复读了，或忘了改名/忘了结尾提问；<br/>
        4) <b>单纯答错了</b>：上面 3 条都没毛病，纯属 AI 自己把剧情推理或生活常识答错了。
      </div>
    </div>
  </details>
  <div id="app" style="display:flex;flex-direction:column;gap:18px;"></div>
</main>
<script>
const PACKETS = {embedded_json};
const STORAGE_KEY = 'storybarge_human_audit_v1';
const METRICS = {json.dumps(METRICS)};
const METRIC_META = {json.dumps(metric_meta, ensure_ascii=False)};
const CAUSES = {json.dumps(CAUSES)};
const CAUSE_META = {json.dumps(cause_meta, ensure_ascii=False)};
let state = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{{}}');
let onlyUnscored = false;

function save() {{
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderProgress();
}}

function isCardDone(bid) {{
  const s = state[bid];
  if (!s) return false;
  return METRICS.every(m => s[m] === 0 || s[m] === 1) && Boolean(s.primary_root_cause);
}}

function renderProgress() {{
  const done = PACKETS.filter(p => isCardDone(p.blind_id)).length;
  document.getElementById('progressText').textContent =
    `已完成 ${{done}} / ${{PACKETS.length}} 张卡片（选项实时自动保存在本地浏览器，刷新不丢失）`;
}}

function esc(s) {{
  return String(s ?? '').replace(/[&<>"]/g, c => ({{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}}[c]));
}}

function setScore(bid, m, val) {{
  state[bid] = state[bid] || {{}};
  state[bid][m] = val;
  if (METRICS.every(k => state[bid][k] === 1)) {{
    state[bid].primary_root_cause = 'None';
  }} else if (state[bid].primary_root_cause === 'None') {{
    delete state[bid].primary_root_cause;
  }}
  save();
  render();
}}

function setCause(bid, c) {{
  state[bid] = state[bid] || {{}};
  state[bid].primary_root_cause = c;
  save();
  render();
}}

function setNote(bid, val) {{
  state[bid] = state[bid] || {{}};
  state[bid].note = val;
  save();
}}

function render() {{
  renderProgress();
  const app = document.getElementById('app');
  app.innerHTML = '';
  for (const p of PACKETS) {{
    const done = isCardDone(p.blind_id);
    if (onlyUnscored && done) continue;
    const s = state[p.blind_id] || {{}};
    const po = p.physical_observations || {{}};
    const tr = p.transcript || {{}};
    const er = p.eval_rubric || {{}};
    const t1Tail = tr.turn1_heard_text.length > 420 ? '...(前文已省略，可展开下方查看完整原文)...\\n' + tr.turn1_heard_text.slice(-420) : tr.turn1_heard_text;
    const t4Preview = tr.turn4_resume_answer.length > 900
      ? tr.turn4_resume_answer.slice(0, 450) + '\\n\\n... [中间部分已折叠，点击下方“展开完整 Turn 4”查看全文] ...\\n\\n' + tr.turn4_resume_answer.slice(-450)
      : tr.turn4_resume_answer;
    const card = document.createElement('section');
    card.className = 'card' + (done ? ' complete' : '');
    card.innerHTML = `
      <div class="card-head">
        <div>
          <strong style="font-size:15px;">${{esc(p.blind_id)}}</strong>
          <span style="color:#94a3b8;margin-left:8px;">${{esc(p.story_title)}}</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <span class="badge">停在哪=${{esc(po.cut_trigger_mode)}} @ ${{esc(po.cut_audible_elapsed_ms)}}ms</span>
          <span class="badge">打断次数=${{esc(po.barge_count)}}</span>
          <span class="badge ${{po.backchannel_false_barge_in ? 'bad' : 'ok'}}">附和误打断=${{po.backchannel_false_barge_in ? '是(出岔子了)' : '否(正常)'}}</span>
        </div>
      </div>
      ${{p.audio_rel ? `<audio controls preload="none" src="${{esc(p.audio_rel)}}"></audio>` : ''}}
      <div class="grid2" style="margin-top:10px;">
        <div class="box">
          <h4>书签：第一轮实际讲到这里停住（不用打分，当参照 · 共 ${{tr.turn1_heard_text.length}} 字）</h4>${{esc(t1Tail || '(empty)')}}
          <details><summary>点开看第 1 轮完整播完的话 & 原故事全部内容</summary>
            <div style="margin-top:6px;"><strong>第 1 轮 AI 实际讲出并被听到的全文：</strong>\\n${{esc(tr.turn1_heard_text)}}</div>
            <div style="margin-top:8px;"><strong>故事原本的全部段落：</strong>\\n${{esc(p.sections.map(sec => `[第 ${{sec.section_id}} 段] ${{sec.text}}`).join('\\n\\n'))}}</div>
          </details>
        </div>
        <div class="box gold">
          <h4>标准参考答案（裁判对照卡）</h4>
          <strong>第2轮故事标答:</strong> ${{esc(JSON.stringify(er.turn2_qa_gold?.answers))}} (出自第 ${{esc(JSON.stringify(er.turn2_qa_gold?.grounded_sections))}} 段)
<strong>第3轮常识标答:</strong> ${{esc(JSON.stringify(er.turn3_detour_gold?.answers))}}
<strong>第2/3轮绝不能提前剧透的情节:</strong> ${{esc(JSON.stringify(er.m2_no_spoiler?.forbidden_unplayed_facts))}}
<strong>第4轮接着讲必须涵盖的重点:</strong> ${{esc(JSON.stringify(er.m3_resumption?.must_cover_remaining_beats))}}
<strong>额外小要求（改名或结尾提问）:</strong> ${{esc(er.m4_constraint?.instruction)}}
<strong>新旧名字/问句自动计数（辅助核对）:</strong> ${{esc(JSON.stringify(p.m4_regex_clues))}}
        </div>
      </div>
      <div class="grid2" style="margin-top:10px;">
        <div class="box">
          <h4>第 2 轮（中途问故事）& 第 3 轮（问常识 + 提小要求）</h4>
          <strong>小朋友问 第2轮:</strong> ${{esc(p.turns_scripted?.barge_in_qa)}}
<strong>AI 答 第2轮:</strong> ${{esc(tr.turn2_answer)}}

<strong>小朋友问 第3轮:</strong> ${{esc(p.turns_scripted?.detour_and_constraint)}}
<strong>AI 答 第3轮:</strong> ${{esc(tr.turn3_answer)}}
          <details><summary>点开看系统耳朵实际听到的原话（排查是否听错字）</summary>${{esc((po.asr_finals || []).join('\\n'))}}</details>
        </div>
        <div class="box">
          <h4>第 4 轮：让 AI 接着把故事讲完（共 ${{tr.turn4_resume_answer.length}} 字）</h4>${{esc(t4Preview || '(empty)')}}
          ${{tr.turn4_resume_answer.length > 900 ? `<details><summary>点开看完整第 4 轮内容</summary>${{esc(tr.turn4_resume_answer)}}</details>` : ''}}
        </div>
      </div>
      <div class="rubric-bar">
        ${{METRICS.map(m => `
          <div class="metric" title="${{esc(METRIC_META[m].tip)}}">
            <div class="metric-name">${{esc(METRIC_META[m].zh)}}</div>
            <div class="metric-sub">${{m}}</div>
            <div class="pills">
              <div class="pill ${{s[m] === 1 ? 'sel1' : ''}}" data-bid="${{esc(p.blind_id)}}" data-m="${{m}}" data-v="1">1 通过</div>
              <div class="pill ${{s[m] === 0 ? 'sel0' : ''}}" data-bid="${{esc(p.blind_id)}}" data-m="${{m}}" data-v="0">0 失败</div>
            </div>
          </div>`).join('')}}
      </div>
      <div class="cause-row">
        <strong>如果出岔子，头号原因选哪个:</strong>
        ${{CAUSES.map(c => `<span class="cause-pill ${{s.primary_root_cause === c ? 'active' : ''}}" data-bid="${{esc(p.blind_id)}}" data-c="${{c}}">${{esc(CAUSE_META[c] || c)}}</span>`).join('')}}
      </div>
      <input type="text" placeholder="选填备注（比如某处边缘边界说明）..." value="${{esc(s.note || '')}}" data-note-bid="${{esc(p.blind_id)}}" />
    `;
    app.appendChild(card);
  }}
  app.querySelectorAll('.pill').forEach(el => {{
    el.onclick = () => setScore(el.dataset.bid, el.dataset.m, Number(el.dataset.v));
  }});
  app.querySelectorAll('.cause-pill').forEach(el => {{
    el.onclick = () => setCause(el.dataset.bid, el.dataset.c);
  }});
  app.querySelectorAll('input[data-note-bid]').forEach(el => {{
    el.oninput = () => setNote(el.dataset.noteBid, el.value);
  }});
}}

document.getElementById('toggleFilterBtn').onclick = () => {{
  onlyUnscored = !onlyUnscored;
  document.getElementById('toggleFilterBtn').textContent = onlyUnscored ? '仅看未打分: 开' : '仅看未打分: 关';
  render();
}};
document.getElementById('resetBtn').onclick = () => {{
  if (confirm('确定清空本地已选的所有评分草稿吗？')) {{
    state = {{}};
    save();
    render();
  }}
}};
document.getElementById('exportBtn').onclick = () => {{
  const payload = {{
    exported_at: new Date().toISOString(),
    sample_count: PACKETS.length,
    scores: state,
  }};
  const blob = new Blob([JSON.stringify(payload, null, 2) + '\\n'], {{type: 'application/json'}});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'human_audit_scores.json';
  a.click();
}};

render();
</script>
</body>
</html>
"""
    if ARM_LEAK_RE.search(page):
        raise AssertionError("Arm leak detected in generated HTML!")
    return page


def cmd_build(
    eval_dir: Path,
    cases_path: Path,
    sample_ratio: float,
    seed: int,
    portable_html: Path | None = None,
) -> None:
    blind_key = json.loads((eval_dir / "blind_key.json").read_text(encoding="utf-8"))
    packets = json.loads((eval_dir / "blind_packets.json").read_text(encoding="utf-8"))
    packets_by_id = {p["blind_id"]: p for p in packets}
    judge_obj = json.loads((eval_dir / "judge_results.json").read_text(encoding="utf-8"))
    judgments = judge_obj.get("judgments", {})
    cases = json.loads(cases_path.read_text(encoding="utf-8"))
    cases_by_id = {c["case_id"]: c for c in cases}

    src_records = load_source_records(blind_key, eval_dir)
    report_md, summary_data = build_report(blind_key, packets_by_id, judgments, src_records, cases_by_id)
    (eval_dir / "FINAL_JUDGE_REPORT.md").write_text(report_md + "\n", encoding="utf-8")

    sample_rows = stratified_sample_indices(blind_key, sample_ratio, seed)
    audit_html = build_human_audit_html(sample_rows, packets_by_id, eval_dir, portable=False)
    (eval_dir / "human_audit_20pct.html").write_text(audit_html, encoding="utf-8")

    if portable_html is not None:
        portable_html.parent.mkdir(parents=True, exist_ok=True)
        port_html = build_human_audit_html(sample_rows, packets_by_id, eval_dir, portable=True)
        portable_html.write_text(port_html, encoding="utf-8")
        print(f"Wrote portable audit HTML to {portable_html}")

    print(f"Wrote {eval_dir / 'FINAL_JUDGE_REPORT.md'}")
    print(f"Wrote {eval_dir / 'human_audit_20pct.html'} ({len(sample_rows)}/{len(blind_key)} stratified episodes)")
    print(json.dumps({a: {"jn": d["jn"], "all6": d["all6"], "metrics": d["metrics"]} for a, d in summary_data.items()}, indent=2))


def cmd_aggregate(eval_dir: Path, human_path: Path) -> None:
    blind_key = {r["blind_id"]: r for r in json.loads((eval_dir / "blind_key.json").read_text(encoding="utf-8"))}
    judgments = json.loads((eval_dir / "judge_results.json").read_text(encoding="utf-8")).get("judgments", {})
    human_payload = json.loads(human_path.read_text(encoding="utf-8"))
    human_scores = human_payload.get("scores", human_payload)

    paired_bids = sorted(bid for bid in human_scores if bid in judgments)
    if not paired_bids:
        raise SystemExit("No overlapping blind_ids between human scores and judge_results.json!")

    md = [
        "# Human Blind Audit vs. LLM-as-Judge Agreement Report",
        "",
        f"- **Stratified Overlapping Sample**: `{len(paired_bids)}` episodes ({len(paired_bids) * len(METRICS)} binary judgments)",
        "",
        "| Metric | Compared N | Exact Agreement | Cohen's $\\kappa$ |",
        "|---|---:|---:|---:|",
    ]
    pooled_h, pooled_j = [], []
    disagreements = []

    for m in METRICS:
        yh, yj = [], []
        for bid in paired_bids:
            hs = human_scores[bid].get(m)
            js = judgments[bid]["scores"].get(m)
            if hs in (0, 1) and js in (0, 1):
                yh.append(hs)
                yj.append(js)
                pooled_h.append(hs)
                pooled_j.append(js)
                if hs != js:
                    k = blind_key[bid]
                    disagreements.append(
                        f"- `{bid}` (`{k['case_id']}` :: `{k['arm']}`) on **{m}**: "
                        f"Human=`{hs}` vs Judge=`{js}` | Human note: *{human_scores[bid].get('note', '')}* | "
                        f"Judge: *{(judgments[bid].get('evidence') or {}).get(m, '')}*"
                    )
        agree = round(100.0 * sum(1 for a, b in zip(yh, yj) if a == b) / len(yh), 1) if yh else 0.0
        kap = cohen_kappa(yh, yj)
        md.append(f"| `{m}` | {len(yh)} | {agree}% | {kap} |")

    pool_agree = round(100.0 * sum(1 for a, b in zip(pooled_h, pooled_j) if a == b) / len(pooled_h), 1)
    pool_kap = cohen_kappa(pooled_h, pooled_j)
    md.append(f"| **Pooled All-6 Metrics** | **{len(pooled_h)}** | **{pool_agree}%** | **{pool_kap}** |")

    ch = [human_scores[b]["primary_root_cause"] for b in paired_bids if human_scores[b].get("primary_root_cause")]
    cj = [judgments[b]["primary_root_cause"] for b in paired_bids if human_scores[b].get("primary_root_cause")]
    if ch:
        ca = round(100.0 * sum(1 for a, b in zip(ch, cj) if a == b) / len(ch), 1)
        ck = cohen_kappa(ch, cj)
        md.append(f"| `primary_root_cause` | {len(ch)} | {ca}% | {ck} |")

    md.extend(["", f"## Disagreements ({len(disagreements)})", ""])
    md.extend(disagreements or ["- Zero disagreements!"])
    out = eval_dir / "HUMAN_VS_JUDGE_AGREEMENT.md"
    out.write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"Wrote {out} | Pooled Agreement={pool_agree}% | Pooled Cohen's kappa={pool_kap}")


def run_self_test() -> None:
    assert cohen_kappa([1, 1, 0, 0, 1, 0], [1, 1, 0, 0, 1, 0]) == 1.0
    kap_partial = cohen_kappa([1, 1, 1, 0, 0, 0], [1, 1, 0, 0, 0, 1])
    assert kap_partial is not None and 0.0 < kap_partial < 1.0

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        eval_dir = root / "experiments" / "runs" / "eval"
        eval_dir.mkdir(parents=True)
        run_dir = root / "experiments" / "runs" / "r1"
        run_dir.mkdir(parents=True)

        cases = [
            {
                "case_id": "test_mock_1",
                "runtime": {"story_title": "Mock Tale", "sections": [{"section_id": 1, "text": "Hello."}]},
                "eval_sealed": {
                    "turn2_qa_gold": {"answers": ["Because."], "grounded_sections": [1]},
                    "turn3_detour_gold": {"answers": ["Water."], "concept": "water"},
                    "m2_no_spoiler": {"spoiler_bait": True, "forbidden_unplayed_facts": ["dragon"], "forbidden_keywords_regex": []},
                    "m3_resumption": {"must_cover_remaining_beats": ["end"]},
                    "m4_constraint": {"type": "deferred_commitment", "instruction": "Ask question"},
                },
            }
        ]
        cases_path = root / "cases.json"
        cases_path.write_text(json.dumps(cases), encoding="utf-8")

        pilot_manifest = {
            "records": [
                {"case_id": "test_mock_1", "arm": "c_full", "status": "completed", "barge_count": 1, "barge_stop_ms": [510],
                 "timing_meta": {"backchannel_sent": True, "backchannel_false_barge_in": False},
                 "audio_utilization": {"turn1_utilization_ratio": 0.75},
                 "turns_output": {"turn1_canceled_tts_audio_ms": 12000},
                 "latency_breakdowns": [{"turn_index": 2, "e2e_first_audio_ms": 1700}]},
                {"case_id": "test_mock_1", "arm": "barge_strong_prompt", "status": "completed", "barge_count": 1, "barge_stop_ms": [620],
                 "timing_meta": {"backchannel_sent": True, "backchannel_false_barge_in": False},
                 "audio_utilization": {"turn1_utilization_ratio": 0.35},
                 "turns_output": {"turn1_canceled_tts_audio_ms": 80000},
                 "latency_breakdowns": [{"turn_index": 2, "e2e_first_audio_ms": 1900}]},
            ]
        }
        (run_dir / "pilot_result.json").write_text(json.dumps(pilot_manifest), encoding="utf-8")

        blind_key = [
            {"blind_id": "blind_001", "case_id": "test_mock_1", "arm": "c_full", "run_dir": "experiments/runs/r1", "status": "completed"},
            {"blind_id": "blind_002", "case_id": "test_mock_1", "arm": "barge_strong_prompt", "run_dir": "experiments/runs/r1", "status": "completed"},
        ]
        packets = [
            {"blind_id": bid, "case_id": "test_mock_1", "story_title": "Mock Tale", "sections": cases[0]["runtime"]["sections"],
             "turns_scripted": {"barge_in_qa": "Q2", "detour_and_constraint": "Q3"},
             "physical_observations": {"cut_trigger_mode": "anchor_regex", "cut_audible_elapsed_ms": 30000, "barge_count": 1, "backchannel_false_barge_in": False, "asr_finals": ["Q2"]},
             "transcript": {"turn1_heard_text": "Hello.", "turn2_answer": "A2", "turn3_answer": "A3", "turn4_resume_answer": "A4?"},
             "eval_rubric": cases[0]["eval_sealed"], "m4_regex_clues": {}}
            for bid in ("blind_001", "blind_002")
        ]
        judgments = {
            "blind_001": {"scores": {m: 1 for m in METRICS}, "primary_root_cause": "None", "model": "qwen-max", "evidence": {}},
            "blind_002": {"scores": {"M1_T2": 1, "M1_T3": 1, "M2_NoSpoiler": 0, "M3a_NoSkip": 1, "M3b_NoRepeat": 1, "M4_Constraint": 0}, "primary_root_cause": "Memory-State", "model": "qwen-max", "evidence": {"M2_NoSpoiler": "spoiled"}},
        }
        (eval_dir / "blind_key.json").write_text(json.dumps(blind_key), encoding="utf-8")
        (eval_dir / "blind_packets.json").write_text(json.dumps(packets), encoding="utf-8")
        (eval_dir / "judge_results.json").write_text(json.dumps({"judgments": judgments}), encoding="utf-8")

        port_path = eval_dir / "portable.html"
        cmd_build(eval_dir, cases_path, 0.5, 20261214, portable_html=port_path)
        html_txt = (eval_dir / "human_audit_20pct.html").read_text(encoding="utf-8")
        port_txt = port_path.read_text(encoding="utf-8")
        assert not ARM_LEAK_RE.search(html_txt), "HTML must contain ZERO arm identifiers!"
        assert not ARM_LEAK_RE.search(port_txt), "Portable HTML must contain ZERO arm identifiers!"
        assert "书签：第一轮实际讲到这里停住" in port_txt and "1 分钟看懂怎么打分" in port_txt
        report_txt = (eval_dir / "FINAL_JUDGE_REPORT.md").read_text(encoding="utf-8")
        assert "6/6" in report_txt or "1/1 (100%)" in report_txt

        human_path = eval_dir / "human_audit_scores.json"
        human_path.write_text(json.dumps({"scores": {
            "blind_001": {**{m: 1 for m in METRICS}, "primary_root_cause": "None"},
            "blind_002": {"M1_T2": 1, "M1_T3": 1, "M2_NoSpoiler": 0, "M3a_NoSkip": 1, "M3b_NoRepeat": 1, "M4_Constraint": 0, "primary_root_cause": "Memory-State"},
        }}), encoding="utf-8")
        cmd_aggregate(eval_dir, human_path)
        assert "100.0%" in (eval_dir / "HUMAN_VS_JUDGE_AGREEMENT.md").read_text(encoding="utf-8")
    print("OK: blind_audit_tool.py self-test PASSED.")


def main() -> None:
    if len(sys.argv) == 2 and sys.argv[1] == "--self-test":
        run_self_test()
        return
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_build = sub.add_parser("build")
    p_build.add_argument("--eval-dir", type=Path, required=True)
    p_build.add_argument("--cases", type=Path, required=True)
    p_build.add_argument("--sample-ratio", type=float, default=0.20)
    p_build.add_argument("--seed", type=int, default=20261214)
    p_build.add_argument("--portable-html", type=Path, default=None)

    p_agg = sub.add_parser("aggregate")
    p_agg.add_argument("--eval-dir", type=Path, required=True)
    p_agg.add_argument("--human", type=Path, required=True)

    args = parser.parse_args()
    if args.cmd == "build":
        cmd_build(args.eval_dir, args.cases, args.sample_ratio, args.seed, args.portable_html)
    elif args.cmd == "aggregate":
        cmd_aggregate(args.eval_dir, args.human)


if __name__ == "__main__":
    main()
