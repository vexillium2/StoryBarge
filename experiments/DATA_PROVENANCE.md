# Data Provenance & Adaptation Card (`StoryBarge`)

## 1. Upstream Sources (Not Committed; Fetch via `scripts/fetch_datasets.sh`)

| Dataset | Venue | Repository | Pinned Commit SHA | License |
| :--- | :--- | :--- | :--- | :--- |
| **FairytaleQA** | ACL 2022 | `https://github.com/uci-soe/FairytaleQAData` | `a24ddc17364666b7c13a425b9970c87368b03417` | Apache-2.0 (Project Gutenberg public-domain stories + open annotations) |
| **StorySparkQA** | EMNLP 2024 | `https://github.com/neuhai/StorySparkQA` | `ad161e9cd2ecc1a926adc144ce39a5416996aea9` | Open research license (see upstream `LICENSE`) |

Run `bash scripts/fetch_datasets.sh` to download both repositories into `experiments/raw/` (gitignored).

## 2. Selection & Anti-Contamination Protocol

1. **Exact Intersection**: 277 stories present in both FairytaleQA and StorySparkQA (`experiments/tools/select_stories.py`).
2. **Classic / Memorization Exclusion**: Removed 30 widely known classics, myths, poetic sketches, and grim/violent entries to reduce LLM pre-training memorization.
3. **Complete Short-Story Pool**: Filtered to **21 complete short stories** (4–7 contiguous sections, zero truncation, rich early causal/implicit QA + late twists + >=3 StorySparkQA real-world commonsense concepts).
4. **Entity De-Contamination**: Each adapted case applies an explicit `entity_swap_map` (logged in `meta.entity_swap_map`) to titles, characters, and locations while preserving plot causality and FairytaleQA/StorySparkQA provenance IDs.

## 3. Strict Runtime vs. Sealed Evaluation Isolation

Every case in `experiments/data/{dev,test}_cases.json` separates:
- `runtime`: static anonymized story sections + scripted user turns (ONLY object visible to experimental runners);
- `eval_sealed`: gold answers, forbidden unplayed spoiler facts (`M2`), required resumption beats (`M3`), and cross-turn constraint regexes (`M4`) — NEVER read during live runs, enforced by `experiments/tools/validate_cases.py`.
