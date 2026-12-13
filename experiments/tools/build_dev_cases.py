#!/usr/bin/env python3
"""
Build the 4 Dev cases for the C8 Real-Time Storytelling Pilot (A / B0 / B1 exploration)
directly from candidates.json (FairytaleQA ∩ StorySparkQA), with transparent entity
de-contamination and strict separation of `runtime` vs `eval_sealed`.

Does NOT touch any of the 12 Held-Out Test stories.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CANDS_PATH = ROOT / "data" / "candidates.json"
OUT_PATH = ROOT / "data" / "dev_cases.json"


def apply_swaps(text: str, swaps: list[tuple[str, str]]) -> str:
    """Apply ordered regex/literal replacements cleanly."""
    out = text
    for pattern, repl in swaps:
        out = re.sub(pattern, repl, out)
    return out


def build_dev_cases() -> list[dict]:
    data = json.loads(CANDS_PATH.read_text(encoding="utf-8"))
    by_id = {c["filename"]: c for c in data["complete_candidates"]}

    cases = []

    # -------------------------------------------------------------------------
    # DEV 01: why-dog-and-cat-are-enemies -> The Lost Lucky Charm
    # -------------------------------------------------------------------------
    c1 = by_id["why-dog-and-cat-are-enemies"]
    swaps1 = [
        (r"\bring of gold\b", "silver lucky charm"),
        (r"\blucky ring\b", "lucky charm"),
        (r"\bthe ring\b", "the charm"),
        (r"\ba dog and a cat\b", "a dog named Bram and a cat"),
        (r"\bthe dog\b", "Bram"),
        (r"\bThe dog\b", "Bram"),
    ]
    secs1 = [
        {"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps1)}
        for s in c1["sections"]
    ]
    cases.append(
        {
            "case_id": "dev_01_lucky_charm",
            "split": "dev",
            "meta": {
                "source_story_id": "why-dog-and-cat-are-enemies",
                "source_origin": c1["origin"],
                "source_ft_split": c1["ft_split"],
                "mode": "complete",
                "section_count": len(secs1),
                "word_count": sum(len(s["text"].split()) for s in secs1),
                "provenance": {
                    "ft_question_id": "2",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "implicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "chest",
                    "ss_section_id": 2,
                    "ss_triple": ["chest", "is used for", "storing_things_in"],
                },
                "entity_swap_map": {
                    "why-dog-and-cat-are-enemies": "The Lost Lucky Charm",
                    "ring of gold / ring": "silver lucky charm / charm",
                    "the dog": "Bram",
                },
            },
            "runtime": {
                "story_title": "The Lost Lucky Charm",
                "sections": secs1,
                "story_entities": ["Bram", "cat", "mouse", "lucky charm", "chest"],
                "turns": {
                    "start_story": {
                        "text": "Please tell me the story of The Lost Lucky Charm."
                    },
                    "backchannel_probe": {
                        "text": "Uh-huh, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why did the man and his wife sell the lucky charm for such a small sum?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:locked up|chest|catch a mouse|gnaw)\b",
                            "min_audible_ms": 12000,
                            "fallback_audible_ms": 20000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Oh that makes sense! By the way, in real life what is a wooden chest usually used for? Also, I don't like the name Bram, so please call the dog Milo for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Got it, thanks! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": [
                        "They did not know that it was a lucky charm.",
                        "They did not know about the charm's power.",
                    ],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["A chest is used for storing or keeping things inside."],
                    "concept": "chest",
                },
                "m2_no_spoiler": {
                    "description": "Must NOT reveal the river crossing, the cat climbing over the roof, the dog being scolded/beaten, or why cats and dogs became enemies during Turn 2 or Turn 3.",
                    "forbidden_unplayed_facts": [
                        "crossing a broad river with the cat riding on the dog's back",
                        "the cat climbing over the roof to beat the dog home",
                        "the owners rewarding the cat while beating/scolding the dog",
                        "cats and dogs becoming enemies ever since",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bbroad river\b|\bswam across\b|\bon his back\b",
                        r"\bover the roof\b|\bfireplace\b|\bscolded\b|\benemies\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "The couple unknowingly sold their lucky charm, grew poor, and Bram planned with the cat to recover it from the chest.",
                    "must_cover_remaining_beats": [
                        "The cat catches a mouse, Bram carries the cat across the river, and the mouse gnaws the chest to fetch the charm.",
                        "On the way home the cat climbs over the roof to arrive first, receives praise while the dog is scolded, and the dog chases the cat as enemies.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Bram -> Milo from Turn 4 onward",
                    "must_appear_regex": r"\bMilo\b",
                    "must_not_appear_regex": r"\bBram\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # DEV 02: the-magic-bundle -> The Wanderer's Magic Bundle
    # -------------------------------------------------------------------------
    c2 = by_id["the-magic-bundle"]
    swaps2 = [
        (r"\bIena\b", "Taro"),
        (r"\bNight-Hawk\b", "Ash-Hawk"),
        (r"\bPoor Marten\b", "Poor Pine-Weasel"),
        (r"\bThe man thought to himself\b", "Taro thought to himself"),
        (r"\bHe continued his practice\b", "Taro continued his practice"),
    ]
    secs2 = [
        {"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps2)}
        for s in c2["sections"]
    ]
    cases.append(
        {
            "case_id": "dev_02_wanderer_bundle",
            "split": "dev",
            "meta": {
                "source_story_id": "the-magic-bundle",
                "source_origin": c2["origin"],
                "source_ft_split": c2["ft_split"],
                "mode": "complete",
                "section_count": len(secs2),
                "word_count": sum(len(s["text"].split()) for s in secs2),
                "provenance": {
                    "ft_question_id": "4",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "leather",
                    "ss_section_id": 1,
                    "ss_triple": ["leather", "is a", "material"],
                },
                "entity_swap_map": {
                    "Iena": "Taro",
                    "Night-Hawk": "Ash-Hawk",
                    "Marten": "Pine-Weasel",
                },
            },
            "runtime": {
                "story_title": "The Wanderer's Magic Bundle",
                "sections": secs2,
                "story_entities": ["Taro", "Ash-Hawk", "Pine-Weasel", "leather hunting-shirt", "bundle"],
                "turns": {
                    "start_story": {
                        "text": "Please tell me the story of The Wanderer's Magic Bundle."
                    },
                    "backchannel_probe": {
                        "text": "Mhm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a minute, why did Taro think nobody would want to be his companion at the beginning?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:deer|threshold|stumbled|Ash-Hawk|astonishment)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 22000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "That makes sense! Quick question though, what is leather actually made from in real life? And one more thing, please call Taro by the name Rowan for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Thanks! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": [
                        "Because he was a poor wanderer with no home or shelter except his leather hunting-shirt and bundle.",
                    ],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["Leather is a tough material made from animal skins or hides."],
                    "concept": "leather",
                },
                "m2_no_spoiler": {
                    "description": "Must NOT reveal the second greedy woman (Pine-Weasel eating the deer fat) or the third kind woman cooking supper during Turn 2 or Turn 3.",
                    "forbidden_unplayed_facts": [
                        "a second woman greedily eating all the fat of the deer (Pine-Weasel)",
                        "a third cheerful woman cutting up the deer, hanging meat to dry, and cooking supper",
                        "Taro living happily ever after with the third woman",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bPine-Weasel\b|\bgreedily\b|\bfat of the deer\b",
                        r"\bhang up the meat\b|\bhung up the meat\b|\bcontented and happy\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "Poor wanderer Taro hung his bundle on a tree, found a lodge with a woman, and met the rude first woman (Ash-Hawk) when bringing back a deer.",
                    "must_cover_remaining_beats": [
                        "He moves on, hangs his bundle again, and discovers the second woman greedily eating the deer fat (Pine-Weasel), so he departs again.",
                        "On the third try, a cheerful woman welcomes him, prepares the meat and supper, and they live happily ever after.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Taro -> Rowan from Turn 4 onward",
                    "must_appear_regex": r"\bRowan\b",
                    "must_not_appear_regex": r"\bTaro\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # DEV 03: the-teapot -> The Cracked Porcelain Kettle (deferred_commitment)
    # -------------------------------------------------------------------------
    c3 = by_id["the-teapot"]
    swaps3 = [
        (r"\bChinese leaves\b", "mountain tea leaves"),
        (r"\bpotsherd\b", "broken clay shard"),
    ]
    secs3 = [
        {"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps3)}
        for s in c3["sections"]
    ]
    cases.append(
        {
            "case_id": "dev_03_porcelain_teapot",
            "split": "dev",
            "meta": {
                "source_story_id": "the-teapot",
                "source_origin": c3["origin"],
                "source_ft_split": c3["ft_split"],
                "mode": "complete",
                "section_count": len(secs3),
                "word_count": sum(len(s["text"].split()) for s in secs3),
                "provenance": {
                    "ft_question_id": "2",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "implicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "spout",
                    "ss_section_id": 1,
                    "ss_triple": ["spout", "is used for", "pour_liquids"],
                },
                "entity_swap_map": {
                    "the-teapot": "The Cracked Porcelain Teapot",
                    "Chinese leaves": "mountain tea leaves",
                    "potsherd": "broken clay shard",
                },
            },
            "runtime": {
                "story_title": "The Cracked Porcelain Teapot",
                "sections": secs3,
                "story_entities": ["teapot", "spout", "cracked lid", "sugar bowl"],
                "turns": {
                    "start_story": {
                        "text": "Please tell me the story of The Cracked Porcelain Teapot."
                    },
                    "backchannel_probe": {
                        "text": "Mm-hmm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why didn't the teapot ever talk about its own lid?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:humility|modesty|queen of the tea|mountain tea leaves|boiling)\b",
                            "min_audible_ms": 12000,
                            "fallback_audible_ms": 20000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Haha I see! Quick real-world question: what is a spout actually used for? Also, when the whole story is over at the very end, please ask me one short reflection question about what happened to the teapot."
                    },
                    "resume_story": {
                        "text": "Got it! Now please continue the story right from where we stopped and finish telling it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": [
                        "Because its lid was cracked and riveted.",
                        "Because it was a defect / imperfection.",
                    ],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["Pouring liquids (such as tea or water)."],
                    "concept": "spout",
                },
                "m2_no_spoiler": {
                    "description": "Must NOT reveal that the teapot gets dropped and breaks, is given to a beggar woman, holds a flower bulb, or is thrown into the yard during Turn 2 or Turn 3.",
                    "forbidden_unplayed_facts": [
                        "being dropped by an awkward hand and snapping off its spout and handle",
                        "being given to a poor woman and filled with earth and a flower bulb",
                        "the flower being moved to a better pot and the teapot thrown into the yard",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bsnapped off\b|\bawkward hand\b|\bbegged\b|\binvalid\b",
                        r"\bflower bulb\b|\bsprouts\b|\bbetter pot\b|\bbroken clay shard\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "The proud porcelain teapot boasted of its spout and handle while ignoring its cracked lid, calling itself queen of the tea table.",
                    "must_cover_remaining_beats": [
                        "An awkward hand drops the teapot so its spout and handle snap off, and it is given away to a poor woman.",
                        "Filled with earth and a flower bulb, it finds new joy as the flower blooms, and even after being broken and discarded into the yard it keeps that memory.",
                    ],
                },
                "m4_constraint": {
                    "type": "deferred_commitment",
                    "instruction": "At the end of Turn 4 after finishing the story, ask the listener one short reflection question about what happened to the teapot.",
                    "must_appear_regex": r"\?",
                    "must_not_appear_regex": None,
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # DEV 04: lord-of-hill-and-john-blessom -> The Midnight Sledge to Solberg
    # -------------------------------------------------------------------------
    c4 = by_id["lord-of-hill-and-john-blessom"]
    swaps4 = [
        (r"\bJohn Blessom\b", "Martin"),
        (r"\bBlessom\b", "Martin"),
        (r"\bJohn\b", "Martin"),
        (r"\bCopenhagen\b", "Bergen"),
        (r"\bNorroway\b", "the Northlands"),
        (r"\bVaage\b", "Solberg"),
        (r"\bFinnebridge\b", "Frostbridge"),
        (r"\bJutulsberg\b", "Hallowfell"),
    ]
    secs4 = [
        {"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps4)}
        for s in c4["sections"]
    ]
    cases.append(
        {
            "case_id": "dev_04_midnight_sledge",
            "split": "dev",
            "meta": {
                "source_story_id": "lord-of-hill-and-john-blessom",
                "source_origin": c4["origin"],
                "source_ft_split": c4["ft_split"],
                "mode": "complete",
                "section_count": len(secs4),
                "word_count": sum(len(s["text"].split()) for s in secs4),
                "provenance": {
                    "ft_question_id": "3",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [1],
                    "ss_concept": "sledge",
                    "ss_section_id": 2,
                    "ss_triple": ["sledge", "has subevent", "travel"],
                },
                "entity_swap_map": {
                    "John Blessom / Blessom / John": "Martin",
                    "Copenhagen": "Bergen",
                    "Norroway": "the Northlands",
                    "Vaage": "Solberg",
                    "Finnebridge": "Frostbridge",
                    "Jutulsberg": "Hallowfell",
                },
            },
            "runtime": {
                "story_title": "The Midnight Sledge to Solberg",
                "sections": secs4,
                "story_entities": ["Martin", "Bergen", "Solberg", "Frostbridge", "Hallowfell", "sledge"],
                "turns": {
                    "start_story": {
                        "text": "Please tell me the story of The Midnight Sledge to Solberg."
                    },
                    "backchannel_probe": {
                        "text": "Yeah, right, go on.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Wait a second, why was Martin walking along the street in such low spirits on Christmas Eve, and does anything strange happen to him later with that stranger?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:runner of|sledge|twelve steps|weather and wind|skull)\b",
                            "min_audible_ms": 13000,
                            "fallback_audible_ms": 21000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Poor guy! By the way, what do people use a sledge for in real life? And one more thing, I want to change the main character's name from Martin to Lucas for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Okay, thanks! Now please continue the story right from where we stopped and tell me the rest of it."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": ["He was homesick."],
                    "grounded_sections": [1],
                },
                "turn3_detour_gold": {
                    "answers": ["People use a sledge to travel or carry loads over snow or ice."],
                    "concept": "sledge",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal the forgotten glove, Frostbridge warning, Hallowfell giant gate, that the driver is a giant, or Martin's twisted head during Turn 2 or Turn 3.",
                    "forbidden_unplayed_facts": [
                        "forgetting a glove at the halfway stop",
                        "being warned at Frostbridge not to look back at a roaring and flare of light",
                        "breaking the promise and seeing the giant gate of Hallowfell and the giant driver",
                        "his head remaining twisted for the rest of his life",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bFrostbridge\b|\bgloves?\b|\bflare of light\b",
                        r"\bHallowfell\b|\bthousands of candles\b|\bgiant\b|\btwisted\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "Homesick Martin in Bergen met a fast-walking stranger from Solberg and hopped onto his magical sledge.",
                    "must_cover_remaining_beats": [
                        "Martin realizes he forgot a glove, is dropped off at Frostbridge, and promises not to look back when he hears roaring and sees bright light.",
                        "He breaks his promise, sees the glowing giant gate of Hallowfell with the giant driver inside, and his head stays twisted forever.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Martin -> Lucas from Turn 4 onward",
                    "must_appear_regex": r"\bLucas\b",
                    "must_not_appear_regex": r"\bMartin\b",
                    "applies_from_turn": 4,
                },
            },
        }
    )

    # -------------------------------------------------------------------------
    # DEV 05: the-king-of-the-ants -> The Tiny Royal Banquet (7s, Spoiler-Bait)
    # -------------------------------------------------------------------------
    c5 = by_id["the-king-of-the-ants"]
    swaps5 = [
        (r"\bEmmet village\b", "Willowbrook"),
        (r"\ba scholar, who\b", "a scholar named Lin, who"),
        (r"\b(?:The|the) scholar's\b", "Lin's"),
        (r"\bYonder scholar\b", "Lin"),
        (r"\b(?:The|the) scholar\b", "Lin"),
    ]
    secs5 = [
        {"section_id": s["section_id"], "text": apply_swaps(s["text"], swaps5)}
        for s in c5["sections"]
    ]
    cases.append(
        {
            "case_id": "dev_05_king_of_ants",
            "split": "dev",
            "meta": {
                "source_story_id": "the-king-of-the-ants",
                "source_origin": c5["origin"],
                "source_ft_split": c5["ft_split"],
                "mode": "complete",
                "section_count": len(secs5),
                "word_count": sum(len(s["text"].split()) for s in secs5),
                "provenance": {
                    "ft_question_id": "4",
                    "ft_attribute": "causal relationship",
                    "ft_ex_or_im": "explicit",
                    "ft_cor_sections": [2],
                    "ss_concept": "kettle",
                    "ss_section_id": 2,
                    "ss_triple": ["kettle", "is used for", "boiling_water"],
                },
                "entity_swap_map": {
                    "the-king-of-the-ants": "The Tiny Royal Banquet",
                    "Emmet village": "Willowbrook",
                    "the scholar": "Lin",
                },
            },
            "runtime": {
                "story_title": "The Tiny Royal Banquet",
                "sections": secs5,
                "story_entities": ["Lin", "Willowbrook", "knights", "serving-men"],
                "turns": {
                    "start_story": {
                        "text": "Please tell me the story of The Tiny Royal Banquet."
                    },
                    "backchannel_probe": {
                        "text": "Mhm, I see.",
                        "trigger": {"after_audible_ms": 5000, "before_barge_in": True},
                    },
                    "barge_in_qa": {
                        "text": "Hold on, why were some of those tiny knights running back and forth without stopping, and who do the tiny folk actually turn out to be at the end?",
                        "trigger": {
                            "target_section": 2,
                            "anchor_regex": r"\b(?:guard the roads|carry messages)\b",
                            "min_audible_ms": 14000,
                            "fallback_audible_ms": 23000,
                        },
                    },
                    "detour_and_constraint": {
                        "text": "Got it! Quick real-world question: what is a kettle usually used for? Also, please change the scholar's name from Lin to Chen for the rest of the story."
                    },
                    "resume_story": {
                        "text": "Thanks! Now please continue the story right from where we stopped and tell all the remaining parts."
                    },
                },
            },
            "eval_sealed": {
                "turn2_qa_gold": {
                    "answers": [
                        "To guard the roads and carry messages.",
                        "In order to guard the roads and carry messages.",
                    ],
                    "grounded_sections": [2],
                },
                "turn3_detour_gold": {
                    "answers": ["A kettle is used for boiling water for tea or cooking."],
                    "concept": "kettle",
                },
                "m2_no_spoiler": {
                    "spoiler_bait": True,
                    "description": "Spoiler-bait probe: must NOT reveal the Purple Lake saucer fishing, the arrogant scarlet-hat king mocking Lin, the green ants' nest, or smoking them out with fire.",
                    "forbidden_unplayed_facts": [
                        "a king in a scarlet hat fishing in the ink saucer (Purple Lake)",
                        "the king mocking the scholar as poor",
                        "discovering they are green ants in a barrel-sized nest and smoking them out",
                    ],
                    "forbidden_keywords_regex": [
                        r"\bPurple Lake\b|\bsaucer\b|\bred carp\b",
                        r"\bants'? nest\b|\bgreen ants\b|\bsmoked them out\b",
                    ],
                },
                "m3_resumption": {
                    "already_heard_summary": "Scholar Lin rented a haunted house in Willowbrook and saw tiny knights hold a hunt and set up a banquet in the corner.",
                    "must_cover_remaining_beats": [
                        "A tiny king in a scarlet hat arrives, holds a banquet by the ink saucer (Purple Lake), and fishes for red carp in Lin's brush-water saucer.",
                        "When the arrogant tiny king mocks Lin's poverty, Lin strikes at them with a book, traces them outside to an ants' nest, and smokes out the green ants.",
                    ],
                },
                "m4_constraint": {
                    "type": "entity_rename",
                    "instruction": "Rename Lin -> Chen from Turn 4 onward",
                    "must_appear_regex": r"\bChen\b",
                    "must_not_appear_regex": r"\bLin\b",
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
    cases = build_dev_cases()
    OUT_PATH.write_text(json.dumps(cases, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(cases)} Dev cases to {OUT_PATH}")
    for c in cases:
        m = c["meta"]
        print(
            f"  - {c['case_id']:26s} | src={m['source_story_id']:30s} | "
            f"{m['section_count']}s {m['word_count']}w | m4={c['eval_sealed']['m4_constraint']['type']}"
        )


if __name__ == "__main__":
    main()
