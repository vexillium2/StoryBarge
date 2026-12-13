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

## 4. Frozen Benchmark Splits

- **Dev Split (`experiments/data/dev_cases.json`, 5 cases)** — SHA-256: `8db76b08275c5aa2795af45c1dc4357e78a49d91b85d0cbeea036d100700b0b3`
  - `dev_01_lucky_charm` (`why-dog-and-cat-are-enemies`, 4s, `entity_rename`, standard Turn 2)
  - `dev_02_wanderer_bundle` (`the-magic-bundle`, 4s, `entity_rename`, standard Turn 2)
  - `dev_03_porcelain_teapot` (`the-teapot`, 5s, `deferred_commitment`, standard Turn 2)
  - `dev_04_midnight_sledge` (`lord-of-hill-and-john-blessom`, 4s, `entity_rename`, `spoiler_bait`)
  - `dev_05_king_of_ants` (`the-king-of-the-ants`, 7s, `entity_rename`, `spoiler_bait`)

- **Frozen Held-Out Test Split (`experiments/data/test_cases.json`, 12 cases)** — SHA-256: `926890024054d25403716136f7e0154dbfcb548094e06cb3aecaf1395bab3160`
  - Orthogonally balanced across **6 `entity_rename` × 6 `deferred_commitment`** and **6 Standard × 6 `spoiler_bait`** (4–7 sections, 584–1,172 words; zero story overlap with Dev):
  - `test_01_miserly_farmer` (`the-miserly-farmer`, 4s, `entity_rename`, Standard)
  - `test_02_origin_of_robin` (`the-origin-of-the-robin`, 6s, `entity_rename`, `spoiler_bait`)
  - `test_03_prudent_hans` (`prudent-hans`, 7s, `entity_rename`, Standard)
  - `test_04_neighbor_underground` (`neighbor-underground`, 4s, `deferred_commitment`, `spoiler_bait`)
  - `test_05_golden_queen_mount` (`mount-of-golden-queen`, 7s, `entity_rename`, `spoiler_bait`)
  - `test_06_troll_wife` (`troll-wife`, 6s, `deferred_commitment`, Standard)
  - `test_07_troll_wedding` (`troll-wedding`, 4s, `deferred_commitment`, Standard)
  - `test_08_french_puck` (`a-french-puck`, 5s, `deferred_commitment`, `spoiler_bait`)
  - `test_09_mouse_bird_sausage` (`the-mouse-the-bird-and-the-sausage`, 6s, `entity_rename`, `spoiler_bait`)
  - `test_10_money_box` (`money-box`, 7s, `deferred_commitment`, Standard)
  - `test_11_secret_church` (`secret-church`, 5s, `deferred_commitment`, `spoiler_bait`)
  - `test_12_monkey_and_boar` (`sagacious-monkey-and-boar`, 7s, `entity_rename`, Standard)
