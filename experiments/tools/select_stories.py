#!/usr/bin/env python3
"""
Screen and rank candidate stories from the intersection of FairytaleQA (ACL 2022)
and StorySparkQA (EMNLP 2024) for the C8 real-time voice barge-in & memory benchmark.

Outputs:
  - research/story-bench/candidates.json       (full structured data for top candidates)
  - research/story-bench/CANDIDATE_STORIES.md  (human-readable review dossier)
"""

from __future__ import annotations

import csv
import glob
import json
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FT_DIR = ROOT / "raw" / "FairytaleQAData"
SS_DIR = ROOT / "raw" / "StorySparkQA"

# Ultra-famous tales likely memorized verbatim by frontier LLMs (exclude to prevent contamination).
FAMOUS_BLOCKLIST_PATTERNS = [
    "cinderella",
    "red-riding",
    "snow-white",
    "sleeping-beauty",
    "three-little-pigs",
    "ugly-duckling",
    "peter-rabbit",
    "benjamin-bunny",
    "flopsy",
    "jemima-puddle",
    "miss-moppet",
    "happy-prince",
    "selfish-giant",
    "nightingale-and-the-rose",
    "brave-tin-soldier",
    "steadfast-tin-soldier",
    "emperor",
    "little-mermaid",
    "thumbelina",
    "princess-and-the-pea",
    "hansel",
    "gretel",
    "rapunzel",
    "rumpelstiltskin",
    "jack-and-the-beanstalk",
    "jack-the-giant",
    "puss-in-boots",
    "beauty-and-the-beast",
    "goldilocks",
    "three-bears",
    "aladdin",
    "ali-baba",
    "sinbad",
    "pied-piper",
    "frog-prince",
    "snow-queen",
    "match-girl",
    "gingerbread",
    "tom-thumb",
    "chicken-little",
    "tortoise-and-the-hare",
    "boy-who-cried-wolf",
    # Well-known Chinese/East Asian myths or historical tales (high LLM memorization risk)
    "the-lady-of-the-moon",
    "how-the-river-gods-wedding-was-broken-off",
    "laotsze",
    "how-the-five-ancients-became-men",
    "a-legend-of-confucius",
    "notscha",
    # Beatrix Potter classics (widely memorized)
    "jeremy-fisher",
    # Macabre / violent / poetic sketches unsuitable for light interactive storytelling
    "the-corpse-watchers",
    "torre-jeppe",
    "the-death-of-the-hen",
    "aspenclog",
    "mr-korbes",
    "the-abbot-of-inisfalen",
    "two-maidens",
    "grandmother",
    "the-flying-ogre",
]


def is_famous(filename: str) -> bool:
    low = filename.lower()
    return any(pat in low for pat in FAMOUS_BLOCKLIST_PATTERNS)


def load_meta() -> dict[str, dict]:
    meta = {}
    with open(FT_DIR / "story_meta.csv", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            fn = row["filename"].strip()
            meta[fn] = {
                "filename": fn,
                "origin": row["origin"].strip(),
                "split": row["split"].strip(),
                "sections_meta": int(row["sections"]),
                "words_meta": int(row["words"]),
                "questions_meta": int(row["questions"]),
            }
    return meta


def load_sections() -> dict[str, list[dict]]:
    stories = {}
    pattern = str(FT_DIR / "data-by-train-split" / "section-stories" / "all" / "*-story.csv")
    for path in sorted(glob.glob(pattern)):
        base = os.path.basename(path)
        fn = base[: -len("-story.csv")]
        secs = []
        with open(path, encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                sec_id = int(row["section"].strip())
                text = re.sub(r"\s+", " ", row["text"].strip())
                words = len(text.split())
                secs.append({"section_id": sec_id, "text": text, "words": words})
        secs.sort(key=lambda x: x["section_id"])
        stories[fn] = secs
    return stories


def load_fairytale_questions() -> dict[str, list[dict]]:
    qmap: dict[str, list[dict]] = defaultdict(list)
    pattern = str(FT_DIR / "data-by-train-split" / "questions" / "*" / "*-questions.csv")
    for path in sorted(glob.glob(pattern)):
        base = os.path.basename(path)
        fn = base[: -len("-questions.csv")]
        with open(path, encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                cor_raw = (row.get("cor_section") or "").strip()
                sec_ids = [int(x) for x in re.findall(r"\d+", cor_raw)]
                answers = [
                    (row.get(k) or "").strip()
                    for k in ("answer1", "answer4", "answer2", "answer3")
                    if (row.get(k) or "").strip()
                ]
                # Deduplicate preserving order
                seen = set()
                uniq_answers = []
                for a in answers:
                    al = a.lower()
                    if al not in seen:
                        seen.add(al)
                        uniq_answers.append(a)
                qmap[fn].append(
                    {
                        "question_id": (row.get("question_id") or "").strip(),
                        "local_or_sum": (row.get("local-or-sum") or "").strip().lower(),
                        "cor_sections": sec_ids,
                        "attribute1": (row.get("attribute1") or "").strip().lower(),
                        "attribute2": (row.get("attribute2") or "").strip().lower(),
                        "ex_or_im": (row.get("ex-or-im1") or "").strip().lower(),
                        "question": (row.get("question") or "").strip(),
                        "answers": uniq_answers,
                    }
                )
    return qmap


def load_storyspark_questions() -> dict[str, list[dict]]:
    smap: dict[str, list[dict]] = defaultdict(list)
    for split_file in ("train_split.csv", "val_split.csv", "test_split.csv"):
        path = SS_DIR / "data-merged-in-csv" / split_file
        if not path.exists():
            continue
        with open(path, encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                fn = (row.get("story_name") or "").strip()
                sec_raw = (row.get("section_id") or "").strip()
                nums = re.findall(r"\d+", sec_raw)
                sec_id = int(nums[0]) if nums else -1
                smap[fn].append(
                    {
                        "section_id": sec_id,
                        "concept": (row.get("concept (sub)") or "").strip(),
                        "relation": (row.get("relation") or "").strip(),
                        "obj": (row.get("obj") or "").strip(),
                        "question": (row.get("question") or "").strip(),
                        "answer": (row.get("answer") or "").strip(),
                        "ss_split": split_file.replace("_split.csv", ""),
                    }
                )
    return smap


def extract_recurring_proper_nouns(sections: list[dict]) -> list[tuple[str, int, list[int]]]:
    """Find capitalized non-sentence-initial words recurring across >=2 sections (good entity override targets)."""
    stop = {
        "I", "The", "A", "An", "He", "She", "It", "They", "We", "You", "But", "And",
        "Then", "So", "When", "One", "There", "This", "That", "In", "On", "At", "As",
        "For", "Now", "After", "Before", "Once", "If", "Oh", "Ah", "No", "Yes", "Well",
        "All", "My", "His", "Her", "Their", "Our", "Your", "What", "Why", "How", "Who",
        "Where", "Not", "Very", "Just", "Still", "Even", "Here", "God", "Lord", "Heaven",
        "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
    }
    counts: Counter[str] = Counter()
    sec_presence: dict[str, set[int]] = defaultdict(set)
    for sec in sections:
        text = sec["text"]
        # Split sentences roughly; skip first word of each sentence
        sentences = re.split(r'(?<=[.!?])\s+["\']?', text)
        for sent in sentences:
            tokens = re.findall(r"\b[A-Z][a-z]{2,}\b", sent)
            for idx, tok in enumerate(tokens):
                if idx == 0 and sent.lstrip('"\'').startswith(tok):
                    continue
                if tok in stop:
                    continue
                counts[tok] += 1
                sec_presence[tok].add(sec["section_id"])
    recurring = [
        (tok, cnt, sorted(sec_presence[tok]))
        for tok, cnt in counts.most_common(12)
        if len(sec_presence[tok]) >= 2 and cnt >= 3
    ]
    return recurring


def evaluate_story(
    fn: str,
    meta: dict,
    sections: list[dict],
    ft_qs: list[dict],
    ss_qs: list[dict],
    mode: str,
) -> dict | None:
    """
    mode == "complete": use full story (4..7 sections, 380..1150 words)
    mode == "arc4":     use contiguous opening sections 1..4 (380..950 words)
    """
    n_total = len(sections)
    if mode == "complete":
        if not (4 <= n_total <= 7):
            return None
        used_secs = sections
    elif mode == "arc4":
        if n_total < 4:
            return None
        used_secs = sections[:4]
    else:
        raise ValueError(mode)

    used_ids = {s["section_id"] for s in used_secs}
    total_words = sum(s["words"] for s in used_secs)
    if mode == "complete" and not (350 <= total_words <= 1200):
        return None
    if mode == "arc4" and not (380 <= total_words <= 950):
        return None

    # Check individual section word balance (avoid tiny 20-word fragments or giant 450-word walls)
    sec_words = [s["words"] for s in used_secs]
    if min(sec_words) < 45 or max(sec_words) > 360:
        return None

    # Filter FairytaleQA questions that are fully grounded inside used_secs
    in_ft = [q for q in ft_qs if q["cor_sections"] and all(sid in used_ids for sid in q["cor_sections"])]
    early_ids = {used_secs[0]["section_id"], used_secs[1]["section_id"]}
    late_ids = used_ids - early_ids

    early_ft = [q for q in in_ft if max(q["cor_sections"]) in early_ids]
    late_ft = [q for q in in_ft if min(q["cor_sections"]) in late_ids]

    # Rich narrative attributes
    causal_or_feeling_early = [
        q for q in early_ft if q["attribute1"] in ("causal relationship", "feeling", "character", "action")
    ]
    implicit_in = [q for q in in_ft if q["ex_or_im"] == "implicit"]
    pred_or_res = [
        q for q in in_ft if q["attribute1"] in ("prediction", "outcome resolution")
    ]

    # Filter StorySparkQA commonsense questions in used_secs (prefer distinct concepts in sections 1..3)
    in_ss = [q for q in ss_qs if q["section_id"] in used_ids and q["question"] and q["answer"]]
    early_mid_ids = {s["section_id"] for s in used_secs[: min(3, len(used_secs))]}
    early_mid_ss = [q for q in in_ss if q["section_id"] in early_mid_ids]
    # Deduplicate StorySparkQA by concept
    ss_by_concept = {}
    for q in early_mid_ss:
        c = q["concept"].lower()
        if c and c not in ss_by_concept:
            ss_by_concept[c] = q

    if len(early_ft) < 2 or len(late_ft) < 2 or len(ss_by_concept) < 2:
        return None

    recurring_entities = extract_recurring_proper_nouns(used_secs)

    # Check for archaic/noisy tokens (e.g., "thee", "thou", "hath", "'tis")
    full_text = " ".join(s["text"] for s in used_secs)
    archaic_hits = len(re.findall(r"\b(thee|thou|thy|thine|hath|doth|shalt|wilt|wherefore)\b", full_text, re.I))

    # Scoring rubric (transparent & deterministic)
    score = 0.0
    score += 25.0 if mode == "complete" else 10.0  # Strong bonus for complete self-contained story!
    score += min(len(causal_or_feeling_early), 5) * 3.0
    score += min(len(implicit_in), 4) * 3.0
    score += min(len(pred_or_res), 3) * 4.0
    score += min(len(ss_by_concept), 6) * 3.0
    score += 8.0 if recurring_entities else 0.0
    # Ideal total spoken duration ~3 to 5.5 min (450..850 words)
    if 450 <= total_words <= 850:
        score += 10.0
    elif 380 <= total_words <= 1050:
        score += 5.0
    # Slight preference for original test/val split stories (less likely seen in FT-QA training scripts)
    if meta["split"] in ("test", "val"):
        score += 6.0
    # Penalize archaic English
    score -= min(archaic_hits * 2.5, 15.0)

    est_minutes = round(total_words / 145.0, 2)

    return {
        "filename": fn,
        "origin": meta["origin"],
        "ft_split": meta["split"],
        "mode": mode,
        "total_story_sections": n_total,
        "used_sections_count": len(used_secs),
        "used_words": total_words,
        "section_words": sec_words,
        "est_spoken_min": est_minutes,
        "archaic_hits": archaic_hits,
        "score": round(score, 2),
        "counts": {
            "ft_total_in_arc": len(in_ft),
            "ft_early": len(early_ft),
            "ft_late": len(late_ft),
            "ft_implicit": len(implicit_in),
            "ft_pred_or_res": len(pred_or_res),
            "ss_unique_concepts_early_mid": len(ss_by_concept),
            "ss_total_in_arc": len(in_ss),
        },
        "recurring_entities": [
            {"name": n, "count": c, "sections": s} for n, c, s in recurring_entities[:5]
        ],
        "sections": used_secs,
        "ft_questions": in_ft,
        "ss_questions": list(ss_by_concept.values())[:8],
    }


def main() -> None:
    meta = load_meta()
    sections_map = load_sections()
    ft_qmap = load_fairytale_questions()
    ss_qmap = load_storyspark_questions()

    all_ft_names = set(meta.keys()) & set(sections_map.keys())
    all_ss_names = set(ss_qmap.keys())
    overlap = sorted(all_ft_names & all_ss_names)

    print(f"FairytaleQA stories: {len(all_ft_names)}")
    print(f"StorySparkQA stories: {len(all_ss_names)}")
    print(f"Exact overlap stories: {len(overlap)}")

    complete_cands = []
    arc4_cands = []
    excluded_famous = []

    for fn in overlap:
        if is_famous(fn):
            excluded_famous.append(fn)
            continue
        c = evaluate_story(fn, meta[fn], sections_map[fn], ft_qmap[fn], ss_qmap[fn], "complete")
        if c:
            complete_cands.append(c)
        else:
            a = evaluate_story(fn, meta[fn], sections_map[fn], ft_qmap[fn], ss_qmap[fn], "arc4")
            if a:
                arc4_cands.append(a)

    complete_cands.sort(key=lambda x: (-x["score"], x["used_words"]))
    arc4_cands.sort(key=lambda x: (-x["score"], x["used_words"]))

    print(f"Excluded famous stories: {len(excluded_famous)}")
    print(f"Qualified COMPLETE short stories (4-7 sections): {len(complete_cands)}")
    print(f"Qualified 4-section opening arcs (backup):       {len(arc4_cands)}")

    # Select top 20 complete (or fill with arc4 if < 24) with origin diversity check
    top_complete = complete_cands[:20]
    top_arc4 = arc4_cands[:10]
    combined = top_complete + top_arc4

    out_json = ROOT / "data" / "candidates.json"
    out_json.parent.mkdir(parents=True, exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(
            {
                "summary": {
                    "ft_stories": len(all_ft_names),
                    "ss_stories": len(all_ss_names),
                    "overlap": len(overlap),
                    "excluded_famous": excluded_famous,
                    "qualified_complete": len(complete_cands),
                    "qualified_arc4": len(arc4_cands),
                },
                "complete_candidates": top_complete,
                "arc4_candidates": top_arc4,
            },
            f,
            indent=2,
            ensure_ascii=False,
        )

    # Write human-readable Markdown dossier
    lines = []
    lines.append("# Candidate Stories for C8 Real-Time Barge-in & Memory Benchmark\n")
    lines.append(
        f"- **Source Intersection**: FairytaleQA ({len(all_ft_names)}) ∩ StorySparkQA ({len(all_ss_names)}) = **{len(overlap)}** stories\n"
        f"- **Anti-Contamination Filter**: Excluded {len(excluded_famous)} well-known classics\n"
        f"- **Qualified Complete Short Stories (4–7 sections, zero truncation)**: **{len(complete_cands)}**\n"
        f"- **Qualified 4-Section Opening Arcs (backup)**: **{len(arc4_cands)}**\n"
    )

    lines.append("## 1. Top 20 Complete Short Stories (Recommended Pool for 4 Dev + 12 Held-Out Test)\n")
    lines.append(
        "| # | Story ID | Origin | FT Split | Secs | Words (~Min) | FT-QA (Early/Late/Imp/Pred) | SS Concepts | Recurring Entities | Archaic | Score |"
    )
    lines.append("|---:|---|---|---|---:|---:|---|---:|---|---:|---:|")
    for idx, c in enumerate(top_complete, 1):
        cnt = c["counts"]
        ents = ", ".join(f"{e['name']}({e['count']})" for e in c["recurring_entities"][:3]) or "-"
        ft_str = f"{cnt['ft_early']}/{cnt['ft_late']}/{cnt['ft_implicit']}/{cnt['ft_pred_or_res']}"
        lines.append(
            f"| {idx} | `{c['filename']}` | {c['origin']} | {c['ft_split']} | {c['used_sections_count']} | "
            f"{c['used_words']} (~{c['est_spoken_min']}m) | {ft_str} | {cnt['ss_unique_concepts_early_mid']} | "
            f"{ents} | {c['archaic_hits']} | **{c['score']}** |"
        )

    lines.append("\n## 2. Top 10 Opening 4-Section Arcs (Backup Pool)\n")
    lines.append(
        "| # | Story ID | Origin | FT Split | Secs (of Total) | Words (~Min) | FT-QA (Early/Late/Imp/Pred) | SS Concepts | Recurring Entities | Archaic | Score |"
    )
    lines.append("|---:|---|---|---|---|---:|---|---:|---|---:|---:|")
    for idx, c in enumerate(top_arc4, 1):
        cnt = c["counts"]
        ents = ", ".join(f"{e['name']}({e['count']})" for e in c["recurring_entities"][:3]) or "-"
        ft_str = f"{cnt['ft_early']}/{cnt['ft_late']}/{cnt['ft_implicit']}/{cnt['ft_pred_or_res']}"
        lines.append(
            f"| {idx} | `{c['filename']}` | {c['origin']} | {c['ft_split']} | 4/{c['total_story_sections']} | "
            f"{c['used_words']} (~{c['est_spoken_min']}m) | {ft_str} | {cnt['ss_unique_concepts_early_mid']} | "
            f"{ents} | {c['archaic_hits']} | **{c['score']}** |"
        )

    lines.append("\n## 3. Detailed Preview of Top 16 Complete Stories (with Aligned QA & Detour Hooks)\n")
    for idx, c in enumerate(top_complete[:16], 1):
        lines.append(f"### {idx}. `{c['filename']}` ({c['origin']}, {c['used_sections_count']} secs, {c['used_words']} words, ~{c['est_spoken_min']} min)\n")
        ents = ", ".join(f"`{e['name']}` (×{e['count']}, secs {e['sections']})" for e in c["recurring_entities"])
        lines.append(f"- **Recurring Entities (override candidates)**: {ents or 'None detected'}\n")
        lines.append("- **Story Sections**:")
        for s in c["sections"]:
            snippet = s["text"][:260] + ("..." if len(s["text"]) > 260 else "")
            lines.append(f"  - **Sect {s['section_id']}** ({s['words']}w): {snippet}")
        lines.append("- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:")
        for q in c["ft_questions"][:6]:
            ans = q["answers"][0] if q["answers"] else ""
            lines.append(
                f"  - `[Sect {q['cor_sections']} | {q['attribute1']} | {q['ex_or_im']}]` Q: {q['question']} → A: _{ans}_"
            )
        lines.append("- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:")
        for q in c["ss_questions"][:4]:
            lines.append(
                f"  - `[Sect {q['section_id']} | concept: {q['concept']}]` Q: {q['question']} → A: _{q['answer']}_"
            )
        lines.append("")

    out_md = ROOT / "CANDIDATE_STORIES.md"
    with open(out_md, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    print(f"\nWrote:\n  - {out_json}\n  - {out_md}")
    print("\nTop 16 Complete Short Stories:")
    for idx, c in enumerate(top_complete[:16], 1):
        cnt = c["counts"]
        ents = [e["name"] for e in c["recurring_entities"][:3]]
        print(
            f"{idx:2d}. {c['filename']:40s} | {c['origin']:22s} | {c['used_sections_count']}s {c['used_words']:4d}w | "
            f"FT({cnt['ft_early']}/{cnt['ft_late']}/imp={cnt['ft_implicit']}/pr={cnt['ft_pred_or_res']}) | "
            f"SS={cnt['ss_unique_concepts_early_mid']} | ent={ents} | score={c['score']}"
        )


if __name__ == "__main__":
    main()
