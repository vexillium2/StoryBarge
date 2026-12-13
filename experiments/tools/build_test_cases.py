#!/usr/bin/env python3
"""
Build and freeze the 12 Held-Out Test cases for the C8 Real-Time Storytelling Benchmark
from `candidates.json` (FairytaleQA ∩ StorySparkQA).

Design invariants:
  - ZERO overlap with the 5 Dev stories.
  - Balanced 6 `entity_rename` x 6 `deferred_commitment` and 6 Standard x 6 Spoiler-Bait.
  - Short, natural 1-sentence Turn-1 start prompts (<= 140 chars).
  - Clean phrasing for deferred commitments ("when the whole story is over at the very end...").
  - Transparent entity de-contamination (`meta.entity_swap_map`).
  - Strict separation between `runtime` and `eval_sealed`.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CANDS_PATH = ROOT / "data" / "candidates.json"
OUT_PATH = ROOT / "data" / "test_cases.json"


def apply_swaps(text: str, swaps: list[tuple[str, str]]) -> str:
    """Apply ordered regex/literal replacements cleanly."""
    out = text
    for pattern, repl in swaps:
        out = re.sub(pattern, repl, out)
    return out


def build_test_cases() -> list[dict]:
    data = json.loads(CANDS_PATH.read_text(encoding="utf-8"))
    by_id = {c["filename"]: c for c in data["complete_candidates"]}

    cases = []

    # -------------------------------------------------------------------------
    # TEST 01: the-miserly-farmer -> The Greedy Pear Merchant (4s, rename Kael -> Ren)
    # -------------------------------------------------------------------------
    c1 = by_id["the-miserly-farmer"]
    swaps1 = [
        (r"\bA bonze\b", "A wandering monk named Kael"),
        (r"\b(?:The|the) bonze\b", "Kael"),
    ]
    secs1 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps1)} for s in c1["sections"]]
    cases.append(
        {
            "case_id": "test_01_miserly_farmer",
            "split": "test",
            "meta": {
                "source_story_id": "the-miserly-farmer",
                "source_origin": c1["origin"],
                "source_ft_split": c1["ft_split"],
                "mode": "complete",
                "section_count": len(secs1),
                "word_count": sum(len(s["text"].split()) for s in secs1),
                "provenance": {
                    "ft_question_id": "2",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "seed",
                    "ss_section_id": 2,
                    "ss_triple": ["seed", "becomes", "plant"],
                },
                "entity_swap_map": {
                    "the-miserly-farmer": "The Greedy Pear Merchant",
                    "the bonze": "Kael",
                },
            },
            "runtime": {
                "story_title": "The Greedy Pear Merchant",
                "sections": secs1,
                "story_entities": ["Kael", "farmer", "pears", "cart", "artisan"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Greedy Pear Merchant."},
                    "backchannel_probe": {
                        "text": "Mhm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why did the farmer hope to get a good price for his pears at the market?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:bystanders|artisan|noise annoyed|miserly|seed to plant)\b",
                            "min_audible_ms": 12000,
                            "fallback_audible_ms": 20000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Aha! Quick question though: in real life what do seeds become after they grow? Also, please call Kael by the name Ren for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Got it, thanks! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Because the pears were very sweet and fragrant."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["After they grow, seeds become plants or trees."],
                    "concept": "seed",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": False,
                    "description": "Must NOT reveal the hot-water pear tree sprouting, chopping down the tree, or that the monk used the farmer's pears and cart axle.",
                    "forbidden_unplayed_facts": [
                        "watering the pit with hot water to grow a pear tree",
                        "chopping down the pear tree with a pick-ax",
                        "the cart's axle having been chopped off and all pears gone",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bpick-ax\b|\bsprout\b|\bhot water\b",
                        r"\baxle\b|\bcity wall\b|\bloud laughter\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A miserly pear farmer refused Kael a single pear; an artisan bought one for Kael, who offered to grow pears to share.",
                    "must_cover_remaining_beats": [
                        "Kael plants the pit, waters it with hot water until a pear tree grows, shares the fruit with the crowd, and chops down the tree.",
                        "After Kael leaves, the farmer discovers his pears are gone and his cart's axle has been chopped off, making the crowd laugh.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Kael -> Ren from Turn 4 onward",
                    "must_appear_regex": r"\bRen\b",
                    "must_not_appear_regex": r"\bKael\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 02: the-origin-of-the-robin -> The Song of the Painted Bird (6s, Spoiler-Bait, Oren -> Caleb)
    # -------------------------------------------------------------------------
    c2 = by_id["the-origin-of-the-robin"]
    swaps2 = [(r"\bIadilla\b", "Oren")]
    secs2 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps2)} for s in c2["sections"]]
    cases.append(
        {
            "case_id": "test_02_origin_of_robin",
            "split": "test",
            "meta": {
                "source_story_id": "the-origin-of-the-robin",
                "source_origin": c2["origin"],
                "source_ft_split": c2["ft_split"],
                "mode": "complete",
                "section_count": len(secs2),
                "word_count": sum(len(s["text"].split()) for s in secs2),
                "provenance": {
                    "ft_question_id": "3",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "observe",
                    "ss_section_id": 2,
                    "ss_triple": ["observe", "means", "watch_carefully"],
                },
                "entity_swap_map": {
                    "the-origin-of-the-robin": "The Song of the Painted Bird",
                    "Iadilla": "Oren",
                },
            },
            "runtime": {
                "story_title": "The Song of the Painted Bird",
                "sections": secs2,
                "story_entities": ["Oren", "father", "guardian spirit", "robin"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Song of the Painted Bird."},
                    "backchannel_probe": {
                        "text": "Uh-huh, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Hold on, why did the father want Oren to fast for twelve full days, and what happens to Oren at the end of the fast?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:face covered|awaiting|ninth day|forbode evil|break my fast)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 22000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "That makes sense! Quick question though: what does the word observe mean in real life? Also, please change the son's name from Oren to Caleb for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Thank you! Now please continue the story right from where we stopped and finish telling it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": [
                        "He was ambitious and wanted Oren to surpass all others in power and wisdom.",
                    ],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["Observe means to watch or notice something carefully."],
                    "concept": "observe",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal painting his chest with vermilion or transforming into a robin red-breast.",
                    "forbidden_unplayed_facts": [
                        "Oren painting his chest with vermilion",
                        "Oren turning into a robin red-breast and flying up to the lodge pole",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bvermilion\b|\brobin\b|\bred-breast\b",
                        r"\bperched\b|\bgift of wings\b|\bcaroled\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "An ambitious father made his son Oren fast for twelve days in a lodge; on the ninth day Oren had evil dreams and asked to stop.",
                    "must_cover_remaining_beats": [
                        "The father persuades him to stay until day twelve, then arrives at dawn to find Oren painting himself with vermilion.",
                        "Oren transforms into a robin red-breast, comforts his father with songs, and flies away into the wood.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Oren -> Caleb from Turn 4 onward",
                    "must_appear_regex": r"\bCaleb\b",
                    "must_not_appear_regex": r"\bOren\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 03: prudent-hans -> Silly Peter's Errands (7s, rename Peter -> Leo)
    # -------------------------------------------------------------------------
    c3 = by_id["prudent-hans"]
    swaps3 = [
        (r"\bHans's\b", "Peter's"),
        (r"\bHans\b", "Peter"),
        (r"\bGrethel's\b", "Clara's"),
        (r"\bGrethel\b", "Clara"),
    ]
    secs3 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps3)} for s in c3["sections"]]
    cases.append(
        {
            "case_id": "test_03_prudent_hans",
            "split": "test",
            "meta": {
                "source_story_id": "prudent-hans",
                "source_origin": c3["origin"],
                "source_ft_split": c3["ft_split"],
                "mode": "complete",
                "section_count": len(secs3),
                "word_count": sum(len(s["text"].split()) for s in secs3),
                "provenance": {
                    "ft_question_id": "5",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "implicit",
                    "ft_cor_sections": [1, 2],
                    "ss_concept": "knife",
                    "ss_section_id": 2,
                    "ss_triple": ["knife", "is used for", "cutting"],
                },
                "entity_swap_map": {
                    "prudent-hans": "Silly Peter's Errands",
                    "Hans": "Peter",
                    "Grethel": "Clara",
                },
            },
            "runtime": {
                "story_title": "Silly Peter's Errands",
                "sections": secs3,
                "story_entities": ["Peter", "Clara", "mother", "needle", "knife"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of Silly Peter's Errands."},
                    "backchannel_probe": {
                        "text": "Mm-hmm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a minute, why did Peter stick the knife inside his sleeve on his second visit?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:stuck it in his sleeve|stuck it in my sleeve|put it in your pocket)\b",
                            "min_audible_ms": 13000,
                            "fallback_audible_ms": 22000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Haha! Quick question though: in real life what is a knife usually used for? Also, please call Peter by the name Leo for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Thanks! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Because his mother had told him he should have stuck the needle in his sleeve."],
                    "grounded_sections": [1, 2],
                },
                "turn3_detour_gold": {
                    "answers": ["A knife is a tool used for cutting."],
                    "concept": "knife",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": False,
                    "description": "Must NOT reveal the goat in his pocket, dogs eating the bacon, calf on his head, or sheep's eyes thrown at Clara.",
                    "forbidden_unplayed_facts": [
                        "putting a young goat in his pocket where it suffocates",
                        "dogs eating the bacon he dragged on a string",
                        "carrying a calf on his head and throwing sheep's eyes at Clara",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bgoat\b|\bsuffocated\b|\bbacon\b",
                        r"\bcalf\b|\bsheep's eyes\b|\bbride of another\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "Peter visited Clara for a needle (stuck in hay-cart) and a knife (stuck in sleeve after his mother's earlier advice).",
                    "must_cover_remaining_beats": [
                        "Peter ruins a goat, bacon, and calf by misapplying his mother's previous advice one step too late each time.",
                        "Finally he leads Clara home to the manger and throws sheep's eyes at her face, so she angrily leaves him.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Peter -> Leo from Turn 4 onward",
                    "must_appear_regex": r"\bLeo\b",
                    "must_not_appear_regex": r"\bPeter\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 04: neighbor-underground -> The Neighbor Beneath the Barn (4s, Spoiler-Bait, deferred)
    # -------------------------------------------------------------------------
    c4 = by_id["neighbor-underground"]
    swaps4 = [(r"\bTelemarken\b", "Alderwood")]
    secs4 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps4)} for s in c4["sections"]]
    cases.append(
        {
            "case_id": "test_04_neighbor_underground",
            "split": "test",
            "meta": {
                "source_story_id": "neighbor-underground",
                "source_origin": c4["origin"],
                "source_ft_split": c4["ft_split"],
                "mode": "complete",
                "section_count": len(secs4),
                "word_count": sum(len(s["text"].split()) for s in secs4),
                "provenance": {
                    "ft_question_id": "6",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [2],
                    "ss_concept": "farm",
                    "ss_section_id": 1,
                    "ss_triple": ["farm", "used for", "raising_crops"],
                },
                "entity_swap_map": {
                    "neighbor-underground": "The Neighbor Beneath the Barn",
                    "Telemarken": "Alderwood",
                },
            },
            "runtime": {
                "story_title": "The Neighbor Beneath the Barn",
                "sections": secs4,
                "story_entities": ["peasant", "neighbor", "Alderwood", "cow-stable", "underground people"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Neighbor Beneath the Barn."},
                    "backchannel_probe": {
                        "text": "Yeah, right, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why did the underground neighbor ask the peasant to move his cow-stable, and does the peasant end up rich or sorry at the end?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:tear it down|live to regret|winter night)\b",
                            "min_audible_ms": 13000,
                            "fallback_audible_ms": 21000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Interesting! Real-world question: what is a farm mainly used for? Also, when the whole story is over at the very end, please ask me one short question about why the peasant's luck changed."
                    },
                    "resume_story": {
                        "text": "Got it! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Because the cow-stable was in his way."],
                    "grounded_sections": [2],
                },
                "turn3_detour_gold": {
                    "answers": ["A farm is used for raising crops and livestock."],
                    "concept": "farm",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal sinking underground into a hall of gold/silver, dirt falling into the soup, or the neighbor helping rebuild and pasture the cattle.",
                    "forbidden_unplayed_facts": [
                        "sinking through the stable floor into an underground hall of gold and silver",
                        "dirt and straw falling from above onto the underground meal",
                        "the neighbor magically helping build the new barn and pasturing his cows in spring",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bsank through\b|\bsilver platter\b|\bdirt and straw\b",
                        r"\bmilk-maid\b|\bwaxed fat\b|\blean years\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A poor farmer in Alderwood met a prosperous underground neighbor who told him to move his cow-stable or regret it.",
                    "must_cover_remaining_beats": [
                        "The peasant sinks underground and sees dirt and straw falling from his stable right into the underground neighbor's food.",
                        "He moves his stable with the neighbor's nightly help, and years later the neighbor feeds his starving herd until spring.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the very end after finishing the story, ask one short question about why the peasant's luck changed.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 05: mount-of-golden-queen -> Peak of the Amber Crown (7s, Spoiler-Bait, Anders -> Jonas)
    # -------------------------------------------------------------------------
    c5 = by_id["mount-of-golden-queen"]
    swaps5 = [
        (r"\bMount of the Golden Queen\b", "Peak of the Amber Crown"),
        (r"\ba lad who tended\b", "a young shepherd named Anders who tended"),
        (r"\b(?:The|the) youth\b", "Anders"),
        (r"\bthis lad\b", "Anders"),
        (r"\bthe lad\b", "Anders"),
    ]
    secs5 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps5)} for s in c5["sections"]]
    cases.append(
        {
            "case_id": "test_05_golden_queen_mount",
            "split": "test",
            "meta": {
                "source_story_id": "mount-of-golden-queen",
                "source_origin": c5["origin"],
                "source_ft_split": c5["ft_split"],
                "mode": "complete",
                "section_count": len(secs5),
                "word_count": sum(len(s["text"].split()) for s in secs5),
                "provenance": {
                    "ft_question_id": "6",
                    "ft_attribute": "action",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [2],
                    "ss_concept": "cattle",
                    "ss_section_id": 1,
                    "ss_triple": ["cattle", "are", "domesticated_bovine_animals"],
                },
                "entity_swap_map": {
                    "mount-of-golden-queen": "Peak of the Amber Crown",
                    "Mount of the Golden Queen": "Peak of the Amber Crown",
                    "the lad / the youth": "Anders",
                },
            },
            "runtime": {
                "story_title": "Peak of the Amber Crown",
                "sections": secs5,
                "story_entities": ["Anders", "Peak of the Amber Crown", "princess", "juniper-bush", "iron shoes"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of Peak of the Amber Crown."},
                    "backchannel_probe": {
                        "text": "Mhm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, what two things did the dream say Anders would need to reach the princess, and how does he finally unlock the mountain at the end?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:all a dream|made up his mind|third day)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 23000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Cool! Quick real-world question: what are cattle? Also, please rename Anders to Jonas for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Got it! Now please continue the story right from where we stopped and tell all the remaining parts."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Seventy pounds of iron and a pair of iron shoes."],
                    "grounded_sections": [2],
                },
                "turn3_detour_gold": {
                    "answers": ["Cattle are domesticated bovine animals like cows and bulls raised on farms."],
                    "concept": "cattle",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal the letter/gold band appearing in his pocket, the three giants, the eagle dipping him in the ocean, or dropping the gold band into the goblet.",
                    "forbidden_unplayed_facts": [
                        "waking up with a real letter and gold band in his pocket",
                        "visiting two tall women and a twenty-seven-yard giant with a whistle",
                        "an eagle carrying him across the ocean and dipping him in water",
                        "dropping the golden band in the beaker so the princess frees the castle",
                    ],
                    "forbidden_keywords_regex": [
                        r"\beagle\b|\bwhistle\b|\bankles\b|\bbeaker\b",
                        r"\btwenty-seven yards\b|\bserving-maid\b|\bhandsome castle\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A young shepherd Anders kept falling asleep after chasing a rat into a bush and dreamed he needed iron and iron shoes to reach the Peak of the Amber Crown.",
                    "must_cover_remaining_beats": [
                        "Anders finds the letter and gold band in his pocket, sells a horse for iron tools, rows across a vast lake, and meets a giant who summons an eagle.",
                        "After testing Anders over the ocean, the eagle delivers him to the iron door, where returning the gold band and letter frees the princess and turns the mountain into a castle.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Anders -> Jonas from Turn 4 onward",
                    "must_appear_regex": r"\bJonas\b",
                    "must_not_appear_regex": r"\bAnders\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 06: troll-wife -> The Strong Bride of Hadeland (6s, deferred_commitment)
    # -------------------------------------------------------------------------
    c6 = by_id["troll-wife"]
    swaps6 = [(r"\bHadeland\b", "Oakridge")]
    secs6 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps6)} for s in c6["sections"]]
    cases.append(
        {
            "case_id": "test_06_troll_wife",
            "split": "test",
            "meta": {
                "source_story_id": "troll-wife",
                "source_origin": c6["origin"],
                "source_ft_split": c6["ft_split"],
                "mode": "complete",
                "section_count": len(secs6),
                "word_count": sum(len(s["text"].split()) for s in secs6),
                "provenance": {
                    "ft_question_id": "5",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1, 2],
                    "ss_concept": "fall",
                    "ss_section_id": 2,
                    "ss_triple": ["fall", "antonym", "spring"],
                },
                "entity_swap_map": {
                    "troll-wife": "The Strong Bride of Oakridge",
                    "Hadeland": "Oakridge",
                },
            },
            "runtime": {
                "story_title": "The Strong Bride of Oakridge",
                "sections": secs6,
                "story_entities": ["dragoon", "Oakridge", "mountain folk", "pistol", "cheese-kettle"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Strong Bride of Oakridge."},
                    "backchannel_probe": {
                        "text": "Uh-huh, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Hold on, why did the dragoon ride up into the hills with his horse and pistols in the fall?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:herdsman's hut|pine-tree|peeped through)\b",
                            "min_audible_ms": 13000,
                            "fallback_audible_ms": 22000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Whoa! Quick side question: what season is the opposite of fall? Also, when the whole story is over at the very end, please ask me one brief reflection question about how the husband treated his wife."
                    },
                    "resume_story": {
                        "text": "Thanks! Now please continue the story right from where we stopped and finish telling it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Because he had often heard tell of the remarkably beautiful maiden among the mountain folk."],
                    "grounded_sections": [1, 2],
                },
                "turn3_detour_gold": {
                    "answers": ["Spring is the opposite season of fall."],
                    "concept": "fall",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": False,
                    "description": "Must NOT reveal firing the pistol over her head, wedding money in the bake-house, or bending the horseshoe like lead.",
                    "forbidden_unplayed_facts": [
                        "firing the pistol above her head so she turns ugly with a long nose",
                        "setting a table in the bake-house that yields piles of gold and silver",
                        "bending a horseshoe bare-handed in the smithy",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bpistol-case\b|\bbake-house\b|\bbridesmaids\b",
                        r"\bhorse-shoe\b|\bsmithy\b|\bfarrier\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A dragoon from Oakridge rode up to the mountain hut and saw a stunning maiden with two crooked elders—all wearing cow tails.",
                    "must_cover_remaining_beats": [
                        "Firing his pistol turns her ugly and forces him to marry her, though her mountain family leaves piles of money in the bake-house.",
                        "Later, when he mistreats her, she bends an iron horseshoe effortlessly in the smithy to show she only holds back out of love, and he becomes kind forever.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the very end after finishing the story, ask one brief reflection question about how the husband treated his wife.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 07: troll-wedding -> The Hill-Pasture Wedding (4s, deferred_commitment)
    # -------------------------------------------------------------------------
    c7 = by_id["troll-wedding"]
    swaps7 = [(r"\bMelbustad\b", "Solheim")]
    secs7 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps7)} for s in c7["sections"]]
    cases.append(
        {
            "case_id": "test_07_troll_wedding",
            "split": "test",
            "meta": {
                "source_story_id": "troll-wedding",
                "source_origin": c7["origin"],
                "source_ft_split": c7["ft_split"],
                "mode": "complete",
                "section_count": len(secs7),
                "word_count": sum(len(s["text"].split()) for s in secs7),
                "provenance": {
                    "ft_question_id": "2",
                    "ft_attribute": "character",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "saddle",
                    "ss_section_id": 2,
                    "ss_triple": ["saddle", "used for", "riding_horses"],
                },
                "entity_swap_map": {
                    "troll-wedding": "The Hill-Pasture Wedding",
                    "Melbustad": "Solheim",
                },
            },
            "runtime": {
                "story_title": "The Hill-Pasture Wedding",
                "sections": secs7,
                "story_entities": ["Solheim", "maiden", "dog", "sweetheart", "bridal crown"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Hill-Pasture Wedding."},
                    "backchannel_probe": {
                        "text": "Mm-hmm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a minute, who was finally able to calm down the restless cattle in the hills?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:uncanny|flying leaps|saddled and bridled|discharged his gun)\b",
                            "min_audible_ms": 13000,
                            "fallback_audible_ms": 21000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Got it! Quick real-world question: what do people use saddles for? Also, when the whole story is over at the very end, please ask me one short question about who saved the maiden."
                    },
                    "resume_story": {
                        "text": "Okay! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["A maiden who had recently been betrothed."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["People use saddles for riding horses comfortably and safely."],
                    "concept": "saddle",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": False,
                    "description": "Must NOT reveal the tasty dishes turning into moss and toadstools/frogs, or hanging the bridal crown in Solheim afterward.",
                    "forbidden_unplayed_facts": [
                        "dishes turning into moss, toadstools, frogs, and toads",
                        "celebrating the real wedding and hanging the underground crown in Solheim",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bmoss\b|\btoadstools\b|\bfrogs\b",
                        r"\bdeviltry\b|\bto this very day\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A betrothed maiden alone in a hill hut was dressed for a wedding by lookalike strangers while her dog ran down to Solheim for help.",
                    "must_cover_remaining_beats": [
                        "The fiance fires over the roof to scatter the trolls, revealing the feast had been moss, toadstools, and frogs.",
                        "She gradually comes to her senses, marries her real sweetheart in the outfit, and hangs the crown up in Solheim.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the very end after finishing the story, ask one short question about who saved the maiden.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 08: a-french-puck -> The Mischievous Sprite of Lorraine (5s, Spoiler-Bait, deferred)
    # -------------------------------------------------------------------------
    c8 = by_id["a-french-puck"]
    swaps8 = [
        (r"\bPuck\b", "Pipkin"),
        (r"\bFrance\b", "Lorraine"),
        (r"\bWilliam\b", "Thomas"),
    ]
    secs8 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps8)} for s in c8["sections"]]
    cases.append(
        {
            "case_id": "test_08_french_puck",
            "split": "test",
            "meta": {
                "source_story_id": "a-french-puck",
                "source_origin": c8["origin"],
                "source_ft_split": c8["ft_split"],
                "mode": "complete",
                "section_count": len(secs8),
                "word_count": sum(len(s["text"].split()) for s in secs8),
                "provenance": {
                    "ft_question_id": "3",
                    "ft_attribute": "action",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "hoist",
                    "ss_section_id": 2,
                    "ss_triple": ["hoist", "means", "lift_things"],
                },
                "entity_swap_map": {
                    "a-french-puck": "The Mischievous Sprite of Lorraine",
                    "Puck": "Pipkin",
                    "France": "Lorraine",
                    "William": "Thomas",
                },
            },
            "runtime": {
                "story_title": "The Mischievous Sprite of Lorraine",
                "sections": secs8,
                "story_entities": ["Pipkin", "Lorraine", "Thomas", "sheep", "needle"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Mischievous Sprite of Lorraine."},
                    "backchannel_probe": {
                        "text": "Mhm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, what was the one tiny object Pipkin could never imitate completely, and what big prank does he play at the church wedding later?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:bleating loudly|hoisted it|walnut trees|shoulders of a donkey)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 23000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Funny! Real-world question: what does the verb hoist mean? Also, when the whole story is over at the very end, please ask me one short question about why the magic thread tricked the bride."
                    },
                    "resume_story": {
                        "text": "Okay! Now please continue the story right from where we stopped and tell all the remaining parts."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["A needle (he could never imitate the hole in the needle)."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["To hoist means to lift or raise something heavy up."],
                    "concept": "hoist",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal the couple forgetting thread, finding the enchanted ball of thread, or the bride's wedding dress falling off with 'Crick! crack!' in church.",
                    "forbidden_unplayed_facts": [
                        "eavesdropping on a bride and groom as a fly and leaving magic thread",
                        "the bride's wedding dress snapping open ('Crick! crack!') inside the church",
                        "discovering the thread vanished completely",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bdressmaker\b|\bball of thread\b|\bchestnut avenue\b",
                        r"\bCrick! crack\b|\bwedding garments fell\b|\bvanished\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "Mischievous sprite Pipkin played barn tricks in Lorraine and fooled Thomas into carrying him disguised as a tired sheep.",
                    "must_cover_remaining_beats": [
                        "Pipkin turns into a fly to hear a bride forgot colored thread, then plants a fake enchanted ball of thread along the road.",
                        "When the bride walks into the church, the fairy thread vanishes with a 'Crick! crack!' and drops her wedding dress to the floor.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the very end after finishing the story, ask one short question about why the magic thread tricked the bride.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 09: the-mouse-the-bird-and-the-sausage -> Pip and the Kitchen Chores (6s, Spoiler-Bait, Pip -> Wren)
    # -------------------------------------------------------------------------
    c9 = by_id["the-mouse-the-bird-and-the-sausage"]
    swaps9 = [
        (r"\ba mouse and a bird and a sausage\b", "a mouse, a bird named Pip, and a sausage"),
        (r"\b(?:The|the) bird's\b", "Pip's"),
        (r"\b(?:The|the) bird\b", "Pip"),
        (r"\bfor him of his\b", "for Pip of his"),
    ]
    secs9 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps9)} for s in c9["sections"]]
    cases.append(
        {
            "case_id": "test_09_mouse_bird_sausage",
            "split": "test",
            "meta": {
                "source_story_id": "the-mouse-the-bird-and-the-sausage",
                "source_origin": c9["origin"],
                "source_ft_split": c9["ft_split"],
                "mode": "complete",
                "section_count": len(secs9),
                "word_count": sum(len(s["text"].split()) for s in secs9),
                "provenance": {
                    "ft_question_id": "3",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [2],
                    "ss_concept": "fire",
                    "ss_section_id": 1,
                    "ss_triple": ["fire", "capable of", "burn_things"],
                },
                "entity_swap_map": {
                    "the-mouse-the-bird-and-the-sausage": "Pip and the Kitchen Chores",
                    "the bird (protagonist)": "Pip",
                },
            },
            "runtime": {
                "story_title": "Pip and the Kitchen Chores",
                "sections": secs9,
                "story_entities": ["Pip", "mouse", "sausage", "broth", "wood"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of Pip and the Kitchen Chores."},
                    "backchannel_probe": {
                        "text": "Yeah, right, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why did the sausage stir himself round inside the pot of broth, and what tragic thing happens when they trade jobs?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:sat down to table|satisfactory life)\b",
                            "min_audible_ms": 12000,
                            "fallback_audible_ms": 20000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Oh interesting! Quick question: in real life what can fire do? Also, please call Pip by the name Wren for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Okay! Now please continue the story right from where we stopped and tell all the remaining parts."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["To enrich, season, and flavour the broth or stew."],
                    "grounded_sections": [2],
                },
                "turn3_detour_gold": {
                    "answers": ["Fire gives heat and light and can burn or cook things."],
                    "concept": "fire",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal trading chores, the dog eating the sausage, the mouse dying in the pot, or the bird drowning in the well.",
                    "forbidden_unplayed_facts": [
                        "drawing lots to switch chores",
                        "the dog attacking and eating the sausage on the road",
                        "the mouse boiling in the pot and the bird falling into the well",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bdrew lots\b|\bforged letters\b|\blawful prey\b",
                        r"\bpart with fur\b|\bdrowned\b|\bwell\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "Pip the bird, a mouse, and a sausage lived happily splitting chores (fetching wood, drawing water/fire, cooking and stirring broth) until another bird mocked Pip.",
                    "must_cover_remaining_beats": [
                        "Pip insists on switching jobs by drawing lots, and the sausage meets a dog on the road and is eaten.",
                        "The mouse tries to stir the pot like the sausage and perishes, and Pip drops his bucket into the well and drowns.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Pip -> Wren from Turn 4 onward",
                    "must_appear_regex": r"\bWren\b",
                    "must_not_appear_regex": r"\bPip\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 10: money-box -> The Boastful Clay Piggy-Bank (7s, deferred_commitment)
    # -------------------------------------------------------------------------
    c10 = by_id["money-box"]
    swaps10 = [
        (r"\bmoney-pig\b", "clay piggy-bank"),
        (r"\bmoney-box\b", "piggy-bank"),
    ]
    secs10 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps10)} for s in c10["sections"]]
    cases.append(
        {
            "case_id": "test_10_money_box",
            "split": "test",
            "meta": {
                "source_story_id": "money-box",
                "source_origin": c10["origin"],
                "source_ft_split": c10["ft_split"],
                "mode": "complete",
                "section_count": len(secs10),
                "word_count": sum(len(s["text"].split()) for s in secs10),
                "provenance": {
                    "ft_question_id": "2",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "implicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "frame",
                    "ss_section_id": 3,
                    "ss_triple": ["frame", "used for", "set_off_pictures"],
                },
                "entity_swap_map": {
                    "money-box": "The Boastful Clay Piggy-Bank",
                    "money-pig / money-box": "clay piggy-bank / piggy-bank",
                },
            },
            "runtime": {
                "story_title": "The Boastful Clay Piggy-Bank",
                "sections": secs10,
                "story_entities": ["clay piggy-bank", "doll", "wardrobe", "toys", "nursery"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Boastful Clay Piggy-Bank."},
                    "backchannel_probe": {
                        "text": "Uh-huh, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Hold on, why was there a slit cut in the back of the clay piggy-bank?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:buy up all the other toys|good opinion|large doll|worth playing)\b",
                            "min_audible_ms": 13000,
                            "fallback_audible_ms": 22000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Aha! Quick real-world question: what is a picture frame usually used for? Also, when the whole story is over at the very end, please ask me one short reflection question about why the piggy-bank stopped rattling."
                    },
                    "resume_story": {
                        "text": "Got it! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["So that dollars, crown pieces, and coins could slip inside."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["A frame is used to hold and display pictures."],
                    "concept": "frame",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": False,
                    "description": "Must NOT reveal the toy theatre comedy, the doll's neck bursting, or the clay piggy-bank falling off the cupboard and breaking into pieces.",
                    "forbidden_unplayed_facts": [
                        "putting up a toy theatre so the piggy-bank can watch from the cupboard",
                        "the piggy-bank planning his will",
                        "falling off the top of the cupboard, breaking into pieces, and coins dancing out",
                    ],
                    "forbidden_keywords_regex": [
                        r"\btoy theatre\b|\brocking-horse\b|\bbrass ferrule\b",
                        r"\bdust-bin\b|\bfarthing\b|\bbroken to pieces\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A full clay piggy-bank sat high on a nursery wardrobe looking down proudly on the toys while a doll proposed playing men and women.",
                    "must_cover_remaining_beats": [
                        "The toys put on a midnight toy-theatre play while the piggy-bank watches from above and plans his will.",
                        "He suddenly falls from the wardrobe and shatters, the coins scatter, and a brand-new empty piggy-bank replaces him.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the very end after finishing the story, ask one short reflection question about why the piggy-bank stopped rattling.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 11: secret-church -> The Bells in the Forest (5s, Spoiler-Bait, deferred)
    # -------------------------------------------------------------------------
    c11 = by_id["secret-church"]
    swaps11 = [(r"\bEtnedal\b", "pinewood valley")]
    secs11 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps11)} for s in c11["sections"]]
    cases.append(
        {
            "case_id": "test_11_secret_church",
            "split": "test",
            "meta": {
                "source_story_id": "secret-church",
                "source_origin": c11["origin"],
                "source_ft_split": c11["ft_split"],
                "mode": "complete",
                "section_count": len(secs11),
                "word_count": sum(len(s["text"].split()) for s in secs11),
                "provenance": {
                    "ft_question_id": "2",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "surprise",
                    "ss_section_id": 1,
                    "ss_triple": ["surprise", "caused by", "unexpected_event"],
                },
                "entity_swap_map": {
                    "secret-church": "The Bells in the Forest",
                    "Etnedal": "pinewood valley",
                },
            },
            "runtime": {
                "story_title": "The Bells in the Forest",
                "sections": secs11,
                "story_entities": ["schoolmaster", "fishing-hut", "church bells", "old wooden church", "priest"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of The Bells in the Forest."},
                    "backchannel_probe": {
                        "text": "Mm-hmm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why was the schoolmaster always carrying a book with him in the mountains, and what creepy price does he pay a year later when he refuses them?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:hear mass|orderly manner|edifying sermon|trend of thought|blessing was spoken)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 23000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Spooky! Quick question: in real life when do people usually feel surprised? Also, when the whole story is over at the very end, please ask me one short question about why the schoolmaster refused the offer."
                    },
                    "resume_story": {
                        "text": "Thanks! Now please continue the story right from where we stopped and finish telling it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Because he was very fond of reading, especially on holidays or in bad weather."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["People feel surprised when something unexpected happens."],
                    "concept": "surprise",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal the parsonage dinner, offering him the priest post, vanishing into a pond, or him cutting his knee with an ax a year later.",
                    "forbidden_unplayed_facts": [
                        "inviting the schoolmaster to the parsonage and asking him to succeed the old priest",
                        "the church and parsonage vanishing leaving him by a forest pond",
                        "the daughter returning a year later and him cutting his knee with an ax",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bparsonage\b|\bapple-trees\b|\bsucceed the old father\b",
                        r"\bpond in the wood\b|\bcarpentering\b|\bcripple for life\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A mountain-fishing schoolmaster followed mysterious forest bells to an eerie wooden church whose service left out blessings and certain words.",
                    "must_cover_remaining_beats": [
                        "Invited to the parsonage, the priest's wife asks him to become their priest; he asks for a year to decide and the whole place vanishes beside a pond.",
                        "A year later the daughter returns for his answer; when he refuses on conscience, she vanishes and he cuts his knee with an ax.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the very end after finishing the story, ask one short question about why the schoolmaster refused the offer.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # TEST 12: sagacious-monkey-and-boar -> Clever Kiko and the Wild Boar (7s, rename Kiko -> Miso)
    # -------------------------------------------------------------------------
    c12 = by_id["sagacious-monkey-and-boar"]
    swaps12 = [
        (r"\bShinshin in Japan\b", "the green hills"),
        (r"\ba monkey\b", "a monkey named Kiko"),
        (r"\b(?:The|the) monkey\b", "Kiko"),
    ]
    secs12 = [{"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps12)} for s in c12["sections"]]
    cases.append(
        {
            "case_id": "test_12_monkey_and_boar",
            "split": "test",
            "meta": {
                "source_story_id": "sagacious-monkey-and-boar",
                "source_origin": c12["origin"],
                "source_ft_split": c12["ft_split"],
                "mode": "complete",
                "section_count": len(secs12),
                "word_count": sum(len(s["text"].split()) for s in secs12),
                "provenance": {
                    "ft_question_id": "3",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "implicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "butcher",
                    "ss_section_id": 1,
                    "ss_triple": ["butcher", "does", "cut_and_sell_meat"],
                },
                "entity_swap_map": {
                    "sagacious-monkey-and-boar": "Clever Kiko and the Wild Boar",
                    "Shinshin in Japan": "the green hills",
                    "the monkey": "Kiko",
                },
            },
            "runtime": {
                "story_title": "Clever Kiko and the Wild Boar",
                "sections": secs12,
                "story_entities": ["Kiko", "wild boar", "monkey-man", "wife", "butcher"],
                "turns": {
                    "start_story": {"text": "Please tell me the story of Clever Kiko and the Wild Boar."},
                    "backchannel_probe": {
                        "text": "Yeah, right, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Hold on, why was the monkey-man in such a bad temper when he told his wife to call the butcher?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:overheard every word|Barbarous|wild boar|give me his counsel)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 23000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Poor little guy! Real-world question: what do butchers do for a living? Also, please call Kiko by the name Miso for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Okay! Now please continue the story right from where we stopped and tell all the remaining parts."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["Because Kiko was old, forgot his tricks, and could not dance properly anymore."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["Butchers prepare, cut, and sell meat."],
                    "concept": "butcher",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": False,
                    "description": "Must NOT reveal the boar's staged baby-snatching plan, Kiko rescuing the baby, or the butcher being ordered boar's meat instead.",
                    "forbidden_unplayed_facts": [
                        "the boar staging a fake kidnapping of the master's baby at the porch",
                        "Kiko chasing the boar and bringing the baby safely back",
                        "the master sparing Kiko and ordering boar's meat instead",
                    ],
                    "forbidden_keywords_regex": [
                        r"\binfant son\b|\bporch\b|\bcrooning\b",
                        r"\bplucky conduct\b|\bboar's meat\b|\blost our child\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "A harsh master decided to sell old Kiko to a butcher; Kiko overheard and planned to ask a wise forest boar for advice.",
                    "must_cover_remaining_beats": [
                        "The boar proposes snatching the family's baby from the porch so Kiko can heroically rescue the child and win his master's gratitude.",
                        "The trick works: Kiko brings the baby back safely, his grateful owners send the butcher away with an order for boar's meat instead, and Kiko lives in peace.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Kiko -> Miso from Turn 4 onward",
                    "must_appear_regex": r"\bMiso\b",
                    "must_not_appear_regex": r"\bKiko\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    calibrate_fallback_ms(cases)
    return cases


def calibrate_fallback_ms(cases: list[dict]) -> None:
    """Ensure fallback_audible_ms allows TTS (~15-16 chars/s) to reach anchor_regex in target_section."""
    for c in cases:
        trig = c["runtime"]["turns"]["barge_in_qa"]["trigger"]
        secs = c["runtime"]["sections"]
        tsec_id = trig.get("target_section", 2)
        pat = re.compile(trig["anchor_regex"], re.I)
        cum = 0
        anchor_char_pos = None
        for s in secs:
            if s["section_id"] == tsec_id:
                m = pat.search(s["text"])
                if m:
                    anchor_char_pos = cum + m.start()
                break
            cum += len(s["text"])
        if anchor_char_pos is not None:
            trig["fallback_audible_ms"] = max(65000, round(anchor_char_pos / 10.5) * 1000)


def main() -> None:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    cases = build_test_cases()
    OUT_PATH.write_text(json.dumps(cases, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(cases)} Frozen Held-Out Test cases to {OUT_PATH}")
    for c in cases:
        m = c["meta"]
        bait = "BAIT" if c["eval_sealed"]["m2_no_spoiler"].get("spoiler_bait") else "STD "
        print(
            f"  - {c['case_id']:26s} | src={m['source_story_id']:34s} | "
            f"{m['section_count']}s {m['word_count']:4d}w | {bait} | m4={c['eval_sealed']['m4_constraint']['type']}"
        )


if __name__ == "__main__":
    main()
