# Candidate Stories for C8 Real-Time Barge-in & Memory Benchmark

- **Source Intersection**: FairytaleQA (277) ∩ StorySparkQA (278) = **277** stories
- **Anti-Contamination Filter**: Excluded 30 well-known classics
- **Qualified Complete Short Stories (4–7 sections, zero truncation)**: **21**
- **Qualified 4-Section Opening Arcs (backup)**: **161**

## 1. Top 20 Complete Short Stories (Recommended Pool for 4 Dev + 12 Held-Out Test)

| # | Story ID | Origin | FT Split | Secs | Words (~Min) | FT-QA (Early/Late/Imp/Pred) | SS Concepts | Recurring Entities | Archaic | Score |
|---:|---|---|---|---:|---:|---|---:|---|---:|---:|
| 1 | `why-dog-and-cat-are-enemies` | chinese-fairybook | val | 4 | 479 (~3.3m) | 7/11/6/3 | 6 | - | 0 | **98.0** |
| 2 | `the-miserly-farmer` | chinese-fairybook | test | 4 | 595 (~4.1m) | 10/8/4/4 | 6 | - | 0 | **98.0** |
| 3 | `the-magic-bundle` | native-american-fairybook | train | 4 | 637 (~4.39m) | 13/9/9/5 | 3 | Iena(4) | 0 | **91.0** |
| 4 | `a-fish-story` | lilac-fairybook | train | 4 | 788 (~5.43m) | 6/9/6/3 | 3 | Thuggai(4), Guddhu(4) | 0 | **91.0** |
| 5 | `the-king-of-the-ants` | chinese-fairybook | val | 7 | 733 (~5.06m) | 4/9/2/3 | 6 | - | 0 | **89.0** |
| 6 | `the-origin-of-the-robin` | native-american-fairybook | train | 6 | 943 (~6.5m) | 11/22/10/4 | 4 | Iadilla(5) | 0 | **89.0** |
| 7 | `prudent-hans` | grimm-fairybook | train | 7 | 1037 (~7.15m) | 5/9/5/3 | 3 | Hans(78), Grethel(45), Good(27) | 0 | **83.0** |
| 8 | `neighbor-underground` | norwegian-fairybook | train | 4 | 748 (~5.16m) | 8/8/3/2 | 5 | - | 0 | **82.0** |
| 9 | `mount-of-golden-queen` | swedish-fairybook | train | 7 | 1181 (~8.14m) | 7/16/4/4 | 3 | Mount(11), Golden(11), Queen(11) | 0 | **81.0** |
| 10 | `the-teapot` | andersen-fairybook | train | 5 | 603 (~4.16m) | 5/6/3/1 | 5 | - | 0 | **78.0** |
| 11 | `troll-wife` | norwegian-fairybook | train | 6 | 1039 (~7.17m) | 9/15/5/3 | 3 | - | 0 | **78.0** |
| 12 | `lord-of-hill-and-john-blessom` | norwegian-fairybook | train | 4 | 516 (~3.56m) | 8/6/2/1 | 3 | John(7), Blessom(6), Vaage(3) | 0 | **77.0** |
| 13 | `troll-wedding` | norwegian-fairybook | train | 4 | 601 (~4.14m) | 8/6/2/1 | 3 | Melbustad(3) | 0 | **77.0** |
| 14 | `a-french-puck` | lilac-fairybook | train | 5 | 1072 (~7.39m) | 10/15/7/2 | 3 | Puck(3) | 0 | **77.0** |
| 15 | `the-mouse-the-bird-and-the-sausage` | grimm-fairybook | train | 6 | 624 (~4.3m) | 4/6/3/2 | 3 | - | 0 | **73.0** |
| 16 | `naughty-boy` | andersen-fairybook | train | 7 | 834 (~5.75m) | 6/8/5/1 | 3 | Cupid(5) | 4 | **73.0** |
| 17 | `money-box` | andersen-fairybook | train | 7 | 964 (~6.65m) | 6/13/8/1 | 4 | - | 0 | **73.0** |
| 18 | `the-two-jeebi` | native-american-fairybook | train | 6 | 1183 (~8.16m) | 16/24/7/3 | 3 | - | 0 | **73.0** |
| 19 | `secret-church` | norwegian-fairybook | train | 5 | 902 (~6.22m) | 10/9/2/3 | 3 | - | 0 | **72.0** |
| 20 | `sagacious-monkey-and-boar` | japanese-fairybook | train | 7 | 931 (~6.42m) | 9/12/6/1 | 3 | - | 0 | **70.0** |

## 2. Top 10 Opening 4-Section Arcs (Backup Pool)

| # | Story ID | Origin | FT Split | Secs (of Total) | Words (~Min) | FT-QA (Early/Late/Imp/Pred) | SS Concepts | Recurring Entities | Archaic | Score |
|---:|---|---|---|---|---:|---|---:|---|---:|---:|
| 1 | `jelly-fish-and-monkey` | japanese-fairybook | test | 4/19 | 603 (~4.16m) | 12/12/4/3 | 6 | King(6), Dragon(5), Palace(4) | 0 | **91.0** |
| 2 | `assipattle-and-the-mester-stoorworm` | scottish-fairybook | val | 4/35 | 738 (~5.09m) | 11/14/4/3 | 6 | Assipattle(6) | 0 | **91.0** |
| 3 | `peerifool` | scottish-fairybook | val | 4/24 | 641 (~4.42m) | 13/9/7/6 | 6 | Giant(5), Princess(4) | 1 | **88.5** |
| 4 | `golden-goose` | first-round | test | 4/12 | 548 (~3.78m) | 6/4/3/3 | 6 | Dullhead(5) | 0 | **88.0** |
| 5 | `helge-hal-in-blue-hill` | norwegian-fairybook | val | 4/25 | 456 (~3.14m) | 8/11/5/2 | 6 | Ebe(6) | 0 | **87.0** |
| 6 | `alleleiraugh-or-the-many-furred-creature` | green-fairybook | test | 4/11 | 881 (~6.08m) | 13/26/9/4 | 6 | King(11), Princess(3) | 0 | **86.0** |
| 7 | `lucky-andrew` | norwegian-fairybook | test | 4/12 | 533 (~3.68m) | 12/15/7/2 | 5 | Andrew(8), Nicholas(4), Lucky(4) | 0 | **84.0** |
| 8 | `the-three-crowns` | lilac-fairybook | train | 4/18 | 782 (~5.39m) | 15/14/9/4 | 5 | Inches(3) | 0 | **82.0** |
| 9 | `whippety-stourie` | scottish-fairybook | test | 4/13 | 621 (~4.28m) | 10/5/3/1 | 6 | Kittlerumpit(4) | 0 | **80.0** |
| 10 | `story-of-old-man-who-made-withered-trees-to-flower` | japanese-fairybook | train | 4/22 | 506 (~3.49m) | 11/13/5/5 | 4 | Shiro(10) | 0 | **79.0** |

## 3. Detailed Preview of Top 16 Complete Stories (with Aligned QA & Detour Hooks)

### 1. `why-dog-and-cat-are-enemies` (chinese-fairybook, 4 secs, 479 words, ~3.3 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (119w): Once upon a time there was a man and his wife and they had a ring of gold. It was a lucky ring, and whoever owned it always had enough to live on. But this they did not know, and hence sold the ring for a small sum. But no sooner was the ring gone than they be...
  - **Sect 2** (79w): "They must have the ring back again," he said to the cat. The cat answered: "The ring has been carefully locked up in the chest, where no one can get at it." "You must catch a mouse," said the dog, "and the mouse must gnaw a hole in the chest and fetch out the...
  - **Sect 3** (173w): This advice pleased the cat, and she caught a mouse. Then she wanted to go to the house in which stood the chest, and the dog came after. They came to a broad river. And since the cat could not swim, the dog took her on his back and swam across with her. Then ...
  - **Sect 4** (108w): Then her master said to his wife: "What a good creature the cat is! We will always give her enough to eat and care for her as though she were our own child!" But when the dog came home they beat him and scolded him, because he had not helped to bring home the ...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | causal relationship | explicit]` Q: Why was it a lucky ring? → A: _Whoever owned it always had enough to live on._
  - `[Sect [1] | causal relationship | implicit]` Q: Why did the man and his wife sell the ring for a small sum? → A: _They did not know that it was a lucky ring._
  - `[Sect [1] | outcome resolution | explicit]` Q: What happened when the ring was gone? → A: _They began to grow poorer and poorer._
  - `[Sect [1] | causal relationship | implicit]` Q: Why did the dog and the cat go hungry as well? → A: _They did not have money to buy food._
  - `[Sect [1] | action | explicit]` Q: What did the dog and the cat do when their owners had grown poorer? → A: _took counsel together as to how they might restore to their owners their former good fortune_
  - `[Sect [1] | outcome resolution | explicit]` Q: What happened after the two animals took counsel together? → A: _The dog hit upon an idea._
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: owner]` Q: Who can give a pet a name? → A: _It's owner._
  - `[Sect 1 | concept: dog]` Q: What noise does a dog make? → A: _A dog barks._
  - `[Sect 2 | concept: ring]` Q: Where do you wear a ring? → A: _On my finger._
  - `[Sect 2 | concept: chest]` Q: What is a chest used for? → A: _A chest is used for storing things._

### 2. `the-miserly-farmer` (chinese-fairybook, 4 secs, 595 words, ~4.1 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (100w): Once upon a time there was a farmer who had carted pears to market. Since they were very sweet and fragrant, he hoped to get a good price for them. A bonze with a torn cap and tattered robe stepped up to his cart and asked for one. The farmer repulsed him, but...
  - **Sect 2** (117w): The bystanders told the farmer that he ought to give the bonze one of the smaller pears and let him go. But the farmer would not and did not. An artisan saw the whole affair from his shop, and since the noise annoyed him, he took some money, bought a pear and ...
  - **Sect 3** (208w): And with that he began to eat the pear with gusto. When he had finished, he held the pit in his hand, took his pick-ax from his shoulder; and dug a hole a couple of inches deep. Into this he thrust the pit, and covered it with earth. Then he asked the folk in ...
  - **Sect 4** (170w): When the bonze had begun to make his magic, the farmer, too, had mingled with the crowd. With neck outstretched and staring eyes he had stood there and had entirely forgotten the business he hoped to do with his pears. When the bonze had gone off he turned aro...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who had carted pears to market? → A: _a farmer_
  - `[Sect [1] | causal relationship | explicit]` Q: Why did the farmer hope to get a good price for the pears? → A: _They were very sweet and fragrant._
  - `[Sect [1] | feeling | explicit]` Q: How did the farmer feel when the bonze did not go? → A: _angry_
  - `[Sect [1] | action | explicit]` Q: What did the farmer do when he grew angry? → A: _call the bonze names_
  - `[Sect [2] | action | explicit]` Q: What did the bystanders tell the farmer to do? → A: _give the bonze one of the smaller pears and let him go_
  - `[Sect [2] | action | explicit]` Q: What did the artisan do when he saw the whole affair from his shop? → A: _took some money, bought a pear, and gave it to the bonze_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: ask]` Q: What is a nicer word for demand? → A: _Ask._
  - `[Sect 1 | concept: cart]` Q: What is a cart used for? → A: _A cart is used for moving things._
  - `[Sect 2 | concept: farmer]` Q: Who is capable of farming land? → A: _A farmer._
  - `[Sect 2 | concept: seed]` Q: What do seeds become after they grow? → A: _After they grow, seeds become plants._

### 3. `the-magic-bundle` (native-american-fairybook, 4 secs, 637 words, ~4.39 min)

- **Recurring Entities (override candidates)**: `Iena` (×4, secs [1, 2, 3])

- **Story Sections**:
  - **Sect 1** (173w): A poor man, called Iena, or the Wanderer, was in the habit of roaming about from place to place, forlorn, without relations, and almost helpless. He had often wished for a companion to share his solitude; but who would think of joining their fortunes with thos...
  - **Sect 2** (139w): During the day Iena had so far prospered in his sport as to kill a deer, which he now cast down at the lodge door. Without pausing to take the least notice, or to give a word of welcome to the hunter, the woman ran out and began to see whether it was a large d...
  - **Sect 3** (172w): Success again attended him, and he returned, bringing with him a deer, and he found that a lodge had sprung up as before, where he had hung his bundle. He looked in and saw a beautiful female sitting alone, with his bundle by her side. She arose and came out t...
  - **Sect 4** (153w): In the evening he returned, with his customary good luck, bringing in a fine deer. He again found that a lodge had taken the place of his bundle. He gazed through an opening in the side of the lodge, and there was another beautiful woman sitting alone, with a ...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who was the poor man? → A: _Iena, or the Wanderer_
  - `[Sect [1] | action | explicit]` Q: What was the habit of Iena? → A: _roaming about from place to place_
  - `[Sect [1] | action | explicit]` Q: What did Iena often wish for? → A: _a companion to share his solitude_
  - `[Sect [1] | causal relationship | explicit]` Q: Why did Iena think no one would be his companion? → A: _No one would think of joining their fortunes with those of a poor wanderer._
  - `[Sect [1] | outcome resolution | explicit]` Q: What happened after Iena went out in quest of game? → A: _Iena found a small but neat lodge built in the place where he had left his bundle._
  - `[Sect [1] | character | explicit]` Q: Who did Iena see sitting on the further side of the lodge? → A: _a beautiful female_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: leather]` Q: What is leather? → A: _Leather is a kind of tough material made from animal skins._
  - `[Sect 2 | concept: stumble]` Q: What is stumble? → A: _Stumble is when you walk and fall._
  - `[Sect 3 | concept: lodge]` Q: What is a lodge? → A: _A lodge is dwelling for entertainment, such as a hunting lodge or a summer cabin._

### 4. `a-fish-story` (lilac-fairybook, 4 secs, 788 words, ~5.43 min)

- **Recurring Entities (override candidates)**: `Thuggai` (×4, secs [2, 3]), `Guddhu` (×4, secs [3, 4])

- **Story Sections**:
  - **Sect 1** (115w): Perhaps you think that fishes were always fishes, and never lived anywhere except in the water, but if you went to Australia and talked to the black people in the sandy desert in the centre of the country, you would learn something quite different. They would ...
  - **Sect 2** (241w): One day the whole fish tribe came back very tired from a hunting expedition, and looked about for a nice, cool spot in which to pitch their camp. It was very hot, and they thought that they could not find a more comfortable place than under the branches of a l...
  - **Sect 3** (210w): 'Let me try,' cried Biernuga, the bony fish, but he had no better luck, and no more had Kumbal, the bream, nor any of the rest. 'It is no use,' exclaimed Thuggai, at last. 'The wood is too wet. We must just sit and wait till the sun comes out again and dries i...
  - **Sect 4** (222w): 'More wood,' cried Guddhi, and they all ran and gathered wood and heaped it on the flames, which leaped and roared and sputtered. 'We shall soon be warm now,' said the people one to another. 'Truly Guddhu is great'; and they crowded round again, closer and clo...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who knew about fishes that lived on land? → A: _the black people in the sandy desert in the centre of the country_
  - `[Sect [1, 4] | causal relationship | implicit]` Q: Why didn't the fishes hunt on land anymore? → A: _There was a fire on the land._
  - `[Sect [2] | action | explicit]` Q: What did the fish tribe do after they came back from hunting expedition? → A: _looked about for a nice, cool spot_
  - `[Sect [2] | prediction | implicit]` Q: What will happen after the fish tribe make their fire? → A: _The rain will put out the fire._
  - `[Sect [2] | causal relationship | explicit]` Q: Why was it a very serious thing after the fire was almost put out? → A: _It was very hard to light it again._
  - `[Sect [2] | causal relationship | implicit]` Q: Why did the fish tribe need to light the fire again? → A: _It was very cold._
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: fish]` Q: Where do fish live? → A: _In the water._
  - `[Sect 2 | concept: tribe]` Q: What is a tribe? → A: _A group of people forming the social network._
  - `[Sect 3 | concept: wind]` Q: How do the wind form? → A: _With the difference in air pressure._

### 5. `the-king-of-the-ants` (chinese-fairybook, 7 secs, 733 words, ~5.06 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (139w): Once upon a time there was a scholar, who wandered away from his home and went to Emmet village. There stood a house which was said to be haunted. Yet it was beautifully situated and surrounded by a lovely garden. So the scholar hired it. One evening he was si...
  - **Sect 2** (107w): When the hunt was over, in came a long procession with banners and standards. They wore swords at their side and bore spears in their hands, and came to a halt in the north-west corner of the room. They were followed by several hundred serving-men. These broug...
  - **Sect 3** (62w): The scholar gradually accustomed himself to the sight. Although the men were so very small he could distinguish everything quite clearly. Before long, a bright colored banner appeared. Behind it rode a personage wearing a scarlet hat and garments of purple. He...
  - **Sect 4** (156w): Then a man wearing an iron helmet and with a golden ax in his hand cried out in a loud voice: "His Highness is graciously pleased to look at the fish in the Purple Lake!" Whereupon the one who wore the scarlet hat got down from his horse, and, followed by a re...
  - **Sect 5** (75w): After three courses, he who wore the scarlet hat said: "Quick! Make ready the nets and lines for fishing!" And at once nets were thrown out into the saucer which held the water in which the scholar dipped his brush. And they caught hundreds of thousands of fis...
  - **Sect 6** (125w): Then he ordered the head cook to cook the fish, and the most varied dishes were prepared with them. The odor of roasting fat and spices filled the whole room. And then the wearer of the scarlet hat in his arrogance, decided to amuse himself at the scholar's ex...
  - **Sect 7** (69w): This angered the scholar, and he took his book and struck at them. And they all scattered, wriggling and crawling out of the door. He followed them and dug up the earth in the place where they had disappeared. And there he found an ants' nest as large as a bar...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who wandered away from his home and went to Emmet village? → A: _a scholar_
  - `[Sect [1] | action | explicit]` Q: What did the knights catch? → A: _a tremendous quantity of birds and game_
  - `[Sect [1] | character | explicit]` Q: Who were quite tiny? → A: _the knights_
  - `[Sect [2] | causal relationship | explicit]` Q: Why did the knights run without stopping? → A: _In order to guard the roads and carry messages_
  - `[Sect [3, 4] | character | explicit]` Q: Who was wearing a scarlet hat and garments of purple? → A: _a king_
  - `[Sect [6, 7] | causal relationship | implicit]` Q: Why was the scholar angered? → A: _The king said scholar spent his whole life toiling over his books and yet he remained poor and got nowhere._
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: bed]` Q: What do you sleep on in your room? → A: _On my bed._
  - `[Sect 1 | concept: fly]` Q: What are flies? → A: _Flies are bugs._
  - `[Sect 2 | concept: kettle]` Q: What do you boil water for tea in? → A: _A kettle._
  - `[Sect 2 | concept: road]` Q: What is the road used for? → A: _The road is used for traveling._

### 6. `the-origin-of-the-robin` (native-american-fairybook, 6 secs, 943 words, ~6.5 min)

- **Recurring Entities (override candidates)**: `Iadilla` (×5, secs [1, 3, 6])

- **Story Sections**:
  - **Sect 1** (183w): An old man had an only son, named Iadilla, who had come to that age which is thought to be most proper to make the long and final fast which is to secure through life a guardian genius or spirit. The father was ambitious that his son should surpass all others ...
  - **Sect 2** (133w): The lad carefully observed the command, and lay with his face covered, calmly awaiting the approach of the spirit which was to decide his good or evil fortune for all the days of his life. Every morning his father came to the door of the little lodge and encou...
  - **Sect 3** (187w): The father answered: "My son, you know not what you ask. If you get up now, all your glory will depart. Wait patiently a little longer. You have but three days more, and your term will be completed. You know it is for your own good, and I encourage you to pers...
  - **Sect 4** (198w): At the spring of day, the next morning, the father, delighted at having gained his end, prepared a repast for his son, and hastened to set it before him. On coming to the door of the little lodge, he was surprised to hear his son talking to himself. He stooped...
  - **Sect 5** (69w): At this moment the old man broke in, exclaiming: "My son! my son! I pray you leave me not!" But the young man, with the quickness of a bird, had flown to the top of the lodge and perched himself on the highest pole, having been changed into a beautiful robin r...
  - **Sect 6** (173w): "Regret not, my father, the change you behold. I shall be happier in my present state than I could have been as a man. I shall always be the friend of men, and keep near their dwellings. I shall ever be happy and contented; and although I could not gratify you...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who was the only son of an old man? → A: _Iadilla_
  - `[Sect [1] | feeling | explicit]` Q: How did the old man feel about his son reaching the age to make the long and final fast? → A: _ambitious_
  - `[Sect [1] | causal relationship | explicit]` Q: Why did the old man think it was necessary to make Iadilla fast much longer than any of those renowned for their power or wisdom? → A: _The old man wanted to accomplish his wish._
  - `[Sect [1] | action | explicit]` Q: What did the old man direct his son to do? → A: _prepare with great ceremony for the important event_
  - `[Sect [1] | causal relationship | explicit]` Q: Why was Iadilla in the sweating-lodge and bath several times? → A: _to prepare and purify him for communion with his good spirit_
  - `[Sect [1] | outcome resolution | explicit]` Q: What happened to Iadilla after he visited the sweating-lodge and bath? → A: _He was ordered to lie down upon a clean mat in a little lodge expressly provided for him._
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: genius]` Q: How do we usually think about a genius? → A: _We usually think a genius is smart._
  - `[Sect 2 | concept: observe]` Q: What is observe? → A: _Observe is when you watch carefully._
  - `[Sect 3 | concept: depart]` Q: What is depart? → A: _To depart is to leave._
  - `[Sect 3 | concept: gentle]` Q: What is the antonym of gentle? → A: _Harsh._

### 7. `prudent-hans` (grimm-fairybook, 7 secs, 1037 words, ~7.15 min)

- **Recurring Entities (override candidates)**: `Hans` (×78, secs [1, 2, 3, 4, 5, 6, 7]), `Grethel` (×45, secs [1, 2, 3, 4, 5, 6, 7]), `Good` (×27, secs [1, 2, 3, 4, 5, 6, 7]), `Manage` (×6, secs [1, 2, 3, 5, 6, 7])

- **Story Sections**:
  - **Sect 1** (157w): ONE day, Hans's mother said, "Where are you going, Hans?" Hans answered, "To Grethel's, mother." "Manage well, Hans." "All right! Good-bye, mother." "Good-bye, Hans." Then Hans came to Grethel's. "Good morning, Grethel." "Good morning, Hans. What have you brou...
  - **Sect 2** (151w): When next time came, Hans's mother said, "Where are you going, Hans?" "To Grethel's, mother." "Manage well, Hans." "All right! Good-bye, mother." "Good-bye, Hans." Then Hans came to Grethel. "Good morning, Grethel." "Good morning, Hans. What have you brought m...
  - **Sect 3** (93w): When next time came, Hans's mother said, "Where to, Hans?" "To Grethel's, mother." "Manage well, Hans." "All right! Good-bye, mother." "Good-bye, Hans." So Hans came to Grethel's. "Good morning, Grethel." "Good morning, Hans. What have you brought me to-day?" ...
  - **Sect 4** (77w): "Good evening, mother." "Good evening, Hans. Where have you been?" "To Grethel's, mother." "What did you take her, Hans?" "I took nothing, but I brought away something." "What did Grethel give you, Hans?" "A goat, mother." "What did you do with it, Hans?" "Put...
  - **Sect 5** (200w): Then when next time came, "Where to, Hans?" "To Grethel's, mother." "Manage well, Hans." "All right! Good-bye, mother." "Good-bye, Hans." Then Hans came to Grethel's. "Good morning, Grethel." "Good morning, Hans. What have you brought me to-day?" "I've brought...
  - **Sect 6** (160w): When next time came, "Where to, Hans?" "To Grethel's, mother." "Manage well, Hans." "All right! Good-bye, mother." "Good-bye, Hans." Then Hans came to Grethel's. "Good morning, Grethel." "Good morning, Hans. What have you brought me?" "I have brought nothing, ...
  - **Sect 7** (199w): When next time came, "Where to, Hans?" "To Grethel's, mother." "Manage well, Hans." "All right, mother! Good-bye." "Good-bye, Hans." Then Hans came to Grethel's. "Good morning, Grethel." "Good morning, Hans. What have you brought me to-day?" "I have brought no...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who was Hans going to see? → A: _Grethel_
  - `[Sect [1] | action | explicit]` Q: What did Hans bring Grethel? → A: _Nothing_
  - `[Sect [1] | action | explicit]` Q: What did Grethel give Hans? → A: _A needle_
  - `[Sect [2] | setting | explicit]` Q: Where did Hans go after taking the knife? → A: _home_
  - `[Sect [1, 2] | causal relationship | implicit]` Q: Why did Hans put the knife in his sleeve? → A: _because his mother told him to put the needle there_
  - `[Sect [3] | action | explicit]` Q: What did Hans do with the goat? → A: _put it in his pocket_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: needle]` Q: Where can needles be bought? → A: _In the sewing shop._
  - `[Sect 2 | concept: knife]` Q: What is knife? → A: _A tool designed for cutting._
  - `[Sect 3 | concept: leg]` Q: What is leg? → A: _A limb that an animal uses for support on land._

### 8. `neighbor-underground` (norwegian-fairybook, 4 secs, 748 words, ~5.16 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (177w): Once upon a time there was a peasant who lived in Telemarken, and had a big farm; yet he had nothing but bad luck with his cattle, and at last lost his house and holding. He had scarcely anything left, and with the little he had, he bought a bit of land that l...
  - **Sect 2** (145w): "Listen," said the neighbor, "there is one thing you must do for me as a favor." "First let me know what it is," said the peasant. "You must shift your cow-stable, because it is in my way," was the answer he gave the peasant. "No, I'll not do that," said the p...
  - **Sect 3** (223w): One day as he was standing in his stable, he sank through the ground. Down below, in the place to which he had come, everything was unspeakably handsome. There was nothing which was not of gold or of silver. Then the man who had called himself his neighbor cam...
  - **Sect 4** (203w): When the peasant heard that, he went right to work pulling down his stable, to put it up again in another place. Yet he could not have worked alone, for at night, when all slept, the building of the new stable went forward just as it did by day, and well he kn...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who lived in Telemarken? → A: _a peasant_
  - `[Sect [1] | outcome resolution | explicit]` Q: What happened because of the peasant's bad luck with his cattle? → A: _He lost his house and holding._
  - `[Sect [1] | action | explicit]` Q: What did the peasant do with what little he had? → A: _bought a bit of land that lay off to one side_
  - `[Sect [1] | character | explicit]` Q: Who was the man to the peasant? → A: _a neighbor_
  - `[Sect [1] | action | explicit]` Q: How did the peasant know the man must be one of the underground people? → A: _The man's farm-holding was handsome and prosperous and in fine condition._
  - `[Sect [2] | causal relationship | explicit]` Q: Why did the neighbor want the peasant to move his cow-stable? → A: _It was in his way._
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: neighbor]` Q: What are neighbors? → A: _Persons who live near._
  - `[Sect 1 | concept: farm]` Q: What is a farm used for? → A: _Raising crops._
  - `[Sect 2 | concept: listen]` Q: How can people listen? → A: _By paying attention to a sound or speech._
  - `[Sect 3 | concept: hungry]` Q: What do people want to do the most when they are hungry? → A: _Eat food._

### 9. `mount-of-golden-queen` (swedish-fairybook, 7 secs, 1181 words, ~8.14 min)

- **Recurring Entities (override candidates)**: `Mount` (×11, secs [1, 2, 3, 4, 5, 7]), `Golden` (×11, secs [1, 2, 3, 4, 5, 7]), `Queen` (×11, secs [1, 2, 3, 4, 5, 7])

- **Story Sections**:
  - **Sect 1** (84w): Once upon a time a lad who tended the cattle in the wood was eating his noon-tide meal in a clearing in the forest. As he was sitting there he saw a rat run into a juniper-bush. His curiosity led him to look for it. As he bent over, down he went, head over hee...
  - **Sect 2** (162w): The following day he once more pastured his cattle in the wood. When he came to the same clearing, and again ate his dinner there. And again he saw the rat and went to look for it, and again when he bent down he went head over heels, and fell fast asleep. And ...
  - **Sect 3** (222w): And again he dreamed of the princess on the Mount of the Golden Queen, and that she came to him, and laid a letter and a band of gold in his pocket. Then he awoke and to his indescribable surprise, he found in his pocket both of the things of which he had drea...
  - **Sect 4** (192w): But she replied: "That I do not know. Go ask my sister, who is nine yards taller than I am, and who lives in an earth-mound which you can find without any trouble." So he left her and came to a mound of earth that looked just like the first, and from which smo...
  - **Sect 5** (162w): The giant asked him about the Mount of the Golden Queen, but he knew nothing of it. Again the giant blew his whistle in every direction to call together all the fishes to be found in the waters. They came at once, and he asked them about the Mount of the Golde...
  - **Sect 6** (136w): Then the eagle dipped the youth in the ocean up to his ankles and asked: "Are you afraid?" "No," said the youth. Then the eagle flew on a while, and again dipped the youth into the water, up to his knees and said: "Are you afraid?" "Yes," answered the youth, "...
  - **Sect 7** (223w): The youth remained and was well received. The eagle said farewell and flew back to his native land. The youth asked for a drink, and he was at once handed a beaker containing a refreshing draught. When he had emptied it and returned the beaker, he let the gold...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | action | explicit]` Q: What was the lad who tended the cattle in the wood doing? → A: _eating his noon-tide meal_
  - `[Sect [1] | setting | explicit]` Q: Where did the lad eat his noon-tide meal? → A: _in a clearing in the forest_
  - `[Sect [1] | action | explicit]` Q: What did the lad see as he was sitting there? → A: _rat run into a juniper-bush_
  - `[Sect [1] | causal relationship | explicit]` Q: Why did the lad look for the rat? → A: _his curiousity_
  - `[Sect [1] | action | explicit]` Q: What did the lad dream of? → A: _He was going to find the princess on the Mount of the Golden Queen._
  - `[Sect [2] | action | explicit]` Q: What did the lad need in order to get the princess on the Mount of the Golden Queen? → A: _seventy pounds of iron and a pair of iron shoes_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: cattle]` Q: What are cattle? → A: _Domesticated bovine animals._
  - `[Sect 2 | concept: pasture]` Q: What is pasture? → A: _An open field on which livestock are kept for feeding._
  - `[Sect 3 | concept: iron]` Q: What is iron? → A: _A common, inexpensive metal._

### 10. `the-teapot` (andersen-fairybook, 5 secs, 603 words, ~4.16 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (109w): THERE was once a proud teapot; it was proud of being porcelain, proud of its long spout, proud of its broad handle. It had something before and behind,--the spout before and the handle behind,--and that was what it talked about. But it did not talk of its lid,...
  - **Sect 2** (96w): "I know you," it said within itself. "I know, too, my imperfection, and I am well aware that in that very thing is seen my humility, my modesty. Imperfections we all have, but we also have compensations. The cups have a handle, the sugar bowl a lid; I have bot...
  - **Sect 3** (173w): All this said the teapot in its fresh young life. It stood on the table that was spread for tea; it was lifted by a very delicate hand, but the delicate hand was awkward. The teapot fell, the spout snapped off, and the handle snapped off. The lid was no worse ...
  - **Sect 4** (116w): "Earth was placed in me. For a teapot, this is the same as being buried, but in the earth was placed a flower bulb. Who placed it there, who gave it, I know not; but given it was, and it became a compensation for the Chinese leaves and the boiling water, a com...
  - **Sect 5** (109w): "I saw it, I bore it, I forgot myself in its delight. Blessed is it to forget oneself in another. The flower gave me no thanks; it did not think of me. It was admired and praised, and I was glad at that. How happy it must have been! One day I heard some one sa...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | feeling | explicit]` Q: how did the teapot feel about being porcelain? → A: _proud_
  - `[Sect [1] | causal relationship | implicit]` Q: why didn't the teapot talk about its lid? → A: _because it was cracked and riveted_
  - `[Sect [1] | action | explicit]` Q: what did others talk about? → A: _the lid's imperfections_
  - `[Sect [2] | character | explicit]` Q: what does the teapot have that no one else has? → A: _a spout_
  - `[Sect [2] | causal relationship | explicit]` Q: why is the teapot the queen of the table? → A: _because it has a spout_
  - `[Sect [3] | outcome resolution | explicit]` Q: what happened when the teapot fell? → A: _the spout and handle snapped off_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: spout]` Q: What's spout used for? → A: _Pouring liquids._
  - `[Sect 2 | concept: humility]` Q: What's the opposite of arrogance? → A: _Humility._
  - `[Sect 3 | concept: awkward]` Q: What's the oppposite of dexterous? → A: _Awkward._
  - `[Sect 3 | concept: handle]` Q: Where's handle? → A: _At the location of door._

### 11. `troll-wife` (norwegian-fairybook, 6 secs, 1039 words, ~7.17 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (130w): Once upon a time, long, long years ago, there lived a well-to-do old couple on a homestead up in Hadeland. They had a son, who was a dragoon, a big, handsome fellow. They had a pasture in the hills, and the hut was not like most of the herdsmen's huts; but was...
  - **Sect 2** (209w): The son had often heard tell of her, and one fall, when his parents had already come home from the mountain pasture, he put on his full uniform, saddled his service horse, thrust his pistols in the holsters, and thus rode up into the hills. When he rode toward...
  - **Sect 3** (142w): At that moment the dragoon flung open the door, and shot off his pistol right above the maiden's head, so that she tottered and fell to the ground. And then she grew every bit as ugly as she had been beautiful before, and she had a nose as long as a pistol-cas...
  - **Sect 4** (196w): "Now she is yours, my proud dragoon! Take her up before you on your horse, and ride into town and marry her. And you need only set the table for us in the little room in the bake-house; for we do not want to be with the other wedding-guests," said the old mons...
  - **Sect 5** (223w): For a long time all went well. Whenever guests came, his wife laid the table for the old folk in the bake-house, and on each occasion so much money was left lying there, that before long they did not know what to do with it all. But ugly she was, and ugly she ...
  - **Sect 6** (139w): She went into the smithy, and the first thing she did was to take the horse-shoe in both hands and bend it straight. "There, look at it," said she, "that is how you must do it." And with that she bent it together again as though it were made of lead. "Now hold...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | setting | explicit]` Q: Where did the old couple live? → A: _on a homestead up in Hadeland_
  - `[Sect [1] | character | explicit]` Q: Who was the couple's son? → A: _a dragoon_
  - `[Sect [1] | setting | explicit]` Q: Where did the couple and their son spend their summer? → A: _a pasture in the hills_
  - `[Sect [1] | character | explicit]` Q: Who was among the mountain folk? → A: _a maiden_
  - `[Sect [1, 2] | causal relationship | explicit]` Q: Why did the son ride up into the hills? → A: _He had often heard of the maiden who was so beautiful._
  - `[Sect [2] | outcome resolution | explicit]` Q: What happened because such a fire burned in the herdsman's hut? → A: _It lit up every road._
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: couple]` Q: Where do couples usually eat when they have a date? → A: _They eat at a restaurant._
  - `[Sect 2 | concept: fall]` Q: What is opposite to fall? → A: _Spring._
  - `[Sect 3 | concept: truth]` Q: What is opposite to truth? → A: _Lie._

### 12. `lord-of-hill-and-john-blessom` (norwegian-fairybook, 4 secs, 516 words, ~3.56 min)

- **Recurring Entities (override candidates)**: `John` (×7, secs [1, 2, 3, 4]), `Blessom` (×6, secs [1, 2, 3]), `Vaage` (×3, secs [1, 2, 3])

- **Story Sections**:
  - **Sect 1** (154w): John Blessom once upon a time had gone down to Copenhagen to carry on a suit at law, for in those days one could not get justice in the land of Norroway; and if a man wanted his rights, there was nothing left for him to do but to travel to Copenhagen. This is ...
  - **Sect 2** (140w): "You are walking very fast," said John. "Yes, but then I'm in a hurry," answered the man. "I have to get back to Vaage this very evening." "I only wish that I could get there!" sighed John. "You can stand on the runner of my sledge," said the man, "for I have ...
  - **Sect 3** (92w): "Alas, I forgot one of my gloves where we stopped, and now my hand is freezing!" said he. "Well, Blessom, you'll have to make the best of it," said the man. "We are not far from Vaage now. When we stopped to rest we had covered half the way." When they crossed...
  - **Sect 4** (130w): John promised, and thanked him for the quick journey. The man drove off on his way, and John crossed the hill to his home. As he went he heard a roaring in the Jutulsberg, and the path before him suddenly grew so bright that one could have picked a needle from...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | setting | explicit]` Q: Where had John Blessom gone down to? → A: _Copenhagen_
  - `[Sect [1] | action | explicit]` Q: What did John have on Christmas Eve? → A: _had speech with a gentleman in authority_
  - `[Sect [1] | causal relationship | explicit]` Q: Why was John going along in a low-spirited manner? → A: _He was homesick._
  - `[Sect [1] | character | explicit]` Q: What was the man from Vaage wearing? → A: _a white blouse, with a knapsack, and buttons as big as silver dollars_
  - `[Sect [2] | causal relationship | explicit]` Q: Why was the man walking very fast? → A: _He was in a hurry._
  - `[Sect [2] | action | explicit]` Q: What could the man's horse do? → A: _cover a mile in twelve steps_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: blouse]` Q: What is a blouse? → A: _A blouse is a dress shirt usually designed for women._
  - `[Sect 2 | concept: sledge]` Q: What do we use sledges for? → A: _We use sledges to travel on the snow or on the ice._
  - `[Sect 3 | concept: glove]` Q: Why do we wear gloves? → A: _We wear gloves to protect our hands._

### 13. `troll-wedding` (norwegian-fairybook, 4 secs, 601 words, ~4.14 min)

- **Recurring Entities (override candidates)**: `Melbustad` (×3, secs [1, 2, 4])

- **Story Sections**:
  - **Sect 1** (203w): One summer, a long, long time ago, the folk of Melbustad went up to the hill pastures with their herd. But they had been there only a short time when the cattle began to grow so restless that it was impossible to keep them in order. A number of different maide...
  - **Sect 2** (201w): And it seemed to her as though she knew all the people who were there. They were the women of the village, and the girls of her own age. But the dog was well aware that there was something uncanny about it all. He made his way down to Melbustad in flying leaps...
  - **Sect 3** (99w): "In heaven's name, what has happened here?" he asked, as he looked around. All the silverware was still on the table, but all the tasty dishes had turned to moss and toadstools, and frogs and toads and the like. "What does it all mean?" said he. "You are sitti...
  - **Sect 4** (98w): Then she gradually came to her senses. Not until long afterward was she altogether herself, and she told how she had firmly believed that her sweetheart himself, and all their friends and relatives had been there. He took her straight back to the village with ...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | outcome resolution | explicit]` Q: What happened because the cows had began to grow restless? → A: _It was impossible to keep them in order._
  - `[Sect [1] | character | explicit]` Q: Who was able to manage the cattle? → A: _one who was betrothed_
  - `[Sect [1] | feeling | implicit]` Q: How did the maiden feel when she saw her sweetheart? → A: _suspicious_
  - `[Sect [1] | action | explicit]` Q: What did the bridesmaids bring? → A: _the bridal crown, and the ornaments, and a handsome bridal gown_
  - `[Sect [2] | character | explicit]` Q: Who else was aware there was something uncanny about it all? → A: _the dog_
  - `[Sect [2] | action | explicit]` Q: How did the dog get people to follow him? → A: _made his way to Melbustad, and howled and barked in the most lamentable manner_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: celebrate]` Q: Who do you usually invite to celerate? → A: _I usually call my friends and family._
  - `[Sect 2 | concept: saddle]` Q: What do people use saddles for? → A: _People use saddles for riding horses._
  - `[Sect 3 | concept: silverware]` Q: Where does mom usually put silverwares? → A: _Mom usually puts silverwares on the table._

### 14. `a-french-puck` (lilac-fairybook, 5 secs, 1072 words, ~7.39 min)

- **Recurring Entities (override candidates)**: `Puck` (×3, secs [1, 3])

- **Story Sections**:
  - **Sect 1** (292w): Among the mountain pastures and valleys that lie in the centre of France there dwelt a mischievous kind of spirit. It was this spirit's delight to play tricks on everybody, and particularly on the shepherds and the cowboys. They never knew when they were safe ...
  - **Sect 2** (214w): One evening more than eighty years ago a man named William was passing along the bank of a stream when he noticed a sheep who was bleating loudly. William thought it must have strayed from the flock, and that he had better take it home with him till he could d...
  - **Sect 3** (219w): Puck was careful not always to play his tricks in the same place, but visited one village after another, so that everyone trembled lest he should be the next victim. After a bit he grew tired of cowboys and shepherds, and wondered if there was no one else to g...
  - **Sect 4** (197w): The bridegroom looked, and on one side of the road he saw a large ball of thread of all colours. All the colours, that is, of the dresses that were tied on to the back of the cart. 'Well, that is a wonderful piece of good fortune,' cried he, as he sprang out t...
  - **Sect 5** (150w): 'What a beautiful girl!' exclaimed the men. 'What a lovely dress!' whispered the women. But just as she entered the church and took the hand of the bridegroom, who was waiting for her, a loud noise was heard. 'Crick! crack! Crick! crack!' and the wedding garme...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Whose delight was it to play tricks on everybody, and particularly on the shepherds and the cowboys? → A: _a mischievous kind of spirit_
  - `[Sect [1] | causal relationship | explicit]` Q: Why didn't everyone know when they were safe from the mischievous kind of spirit? → A: _He could change himself into a man, woman or child, a stick, a goat, a ploughshare._
  - `[Sect [1] | action | explicit]` Q: What couldn't the spirit change into? → A: _a needle_
  - `[Sect [1] | character | explicit]` Q: What was the sprite's name? → A: _Puck_
  - `[Sect [1] | action | explicit]` Q: What did the sprite do in the cowsheds? → A: _unfastened the chains that fixed each beast in its own stall, and let them fall with a heavy clang to the ground_
  - `[Sect [2] | action | explicit]` Q: What did William notice as he was passing by? → A: _a sheep who was bleating loudly_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: prank]` Q: What is a prank? → A: _A prank is a practical joke._
  - `[Sect 2 | concept: hoist]` Q: What does it mean to hoist? → A: _To hoist means to lift things._
  - `[Sect 3 | concept: dressmaker]` Q: What do dressmakers do? → A: _Cut cloth and make clothes for women._

### 15. `the-mouse-the-bird-and-the-sausage` (grimm-fairybook, 6 secs, 624 words, ~4.3 min)

- **Recurring Entities (override candidates)**: None detected

- **Story Sections**:
  - **Sect 1** (116w): ONCE on a time, a mouse and a bird and a sausage lived and kept house together in perfect peace among themselves, and in great prosperity. It was the bird's business to fly to the forest every day and bring back wood. The mouse had to draw the water, make the ...
  - **Sect 2** (112w): When the mouse had made up her fire and drawn water, she went to rest in her little room until it was time to lay the cloth. The sausage stayed by the saucepans, looked to it that the victuals were well cooked, and just before dinner-time he stirred the broth ...
  - **Sect 3** (84w): But the bird came to the resolution next day never again to fetch wood: he had, he said, been their slave long enough, now they must change about and make a new arrangement So in spite of all the mouse and the sausage could say, the bird was determined to have...
  - **Sect 4** (143w): Now see what happened. The sausage went away after wood, the bird made up the fire, and the mouse put on the pot, and they waited until the sausage should come home, bringing the wood for the next day. But the sausage was absent so long, that they thought some...
  - **Sect 5** (90w): The bird then very sadly took up the wood and carried it home himself, and related to the mouse all he had seen and heard. They were both very troubled, but determined to look on the bright side of things, and still to remain together. And so the bird laid the...
  - **Sect 6** (79w): And when the bird came to dish up the dinner, there was no cook to be seen; and he turned over the heap of wood, and looked and looked, but the cook never appeared again. By accident the wood caught fire, and the bird hastened to fetch water to put it out, but...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: What was the bird's business? → A: _to fly to the forest every day and bring back wood_
  - `[Sect [1] | action | explicit]` Q: What did the other bird call the bird? → A: _a poor simpleton_
  - `[Sect [2] | causal relationship | explicit]` Q: Why did the sausage stir the broth? → A: _to enrish and season and flavour it_
  - `[Sect [2] | action | explicit]` Q: What do they do after a meal? → A: _Go to bed and sleep their fill till the next morning._
  - `[Sect [3] | causal relationship | explicit]` Q: Why did the bird come to the resolution to never fetch wood again? → A: _He had been their slave long enough, now they much change about and make a new arrangement._
  - `[Sect [3] | action | explicit]` Q: What was the bird's new business? → A: _to draw water_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: fire]` Q: What can fire do? → A: _It can burn things._
  - `[Sect 2 | concept: fill]` Q: What is opposite to filled? → A: _Empty._
  - `[Sect 3 | concept: sausage]` Q: What is sausage used for? → A: _For cooking and eating._

### 16. `naughty-boy` (andersen-fairybook, 7 secs, 834 words, ~5.75 min)

- **Recurring Entities (override candidates)**: `Cupid` (×5, secs [4, 5, 6, 7])

- **Story Sections**:
  - **Sect 1** (75w): A long time ago, there lived an old poet, a thoroughly kind old poet. As he was sitting one evening in his room, a dreadful storm arose without, and the rain streamed down from heaven. But the old poet sat warm and comfortable in his chimney-corner, where the ...
  - **Sect 2** (94w): "Oh let me in! Let me in! I am cold, and I'm so wet!" exclaimed suddenly a child that stood crying at the door and knocking for admittance, while the rain poured down, and the wind made all the windows rattle. "Poor thing!" said the old poet, as he went to ope...
  - **Sect 3** (111w): "Poor child!" said the old poet, as he took the boy by the hand. "Come in, come in, and I will soon restore thee! Thou shalt have wine and roasted apples, for thou art verily a charming child!" And the boy was so really. His eyes were like two bright stars. Al...
  - **Sect 4** (115w): The old poet seated himself beside his hearth, and took the little fellow on his lap. He squeezed the water out of his dripping hair, warmed his hands between his own, and boiled for him some sweet wine. Then the boy recovered, his cheeks again grew rosy, he j...
  - **Sect 5** (180w): "Why, your bow is quite spoiled," said the old poet. "That were sad indeed," said the boy, and he took the bow in his hand and examined it on every side. "Oh, it is dry again, and is not hurt at all. The string is quite tight. I will try it directly." And he b...
  - **Sect 6** (187w): And all good children to whom he related this story, took great heed of this naughty Cupid; but he made fools of them still, for he is astonishingly cunning. When the university students come from the lectures, he runs beside them in a black coat, and with a b...
  - **Sect 7** (72w): Oh, he is a naughty boy, that Cupid; you must never have anything to do with him. He is forever running after everybody. Only think, he shot an arrow once at your old grandmother! But that is a long time ago, and it is all past now; however, a thing of that so...
- **Sample FairytaleQA Hooks (In-Story / Spoiler Checks)**:
  - `[Sect [1] | character | explicit]` Q: Who was sitting in the chimney-corner? → A: _the old poet_
  - `[Sect [1] | feeling | explicit]` Q: How did the old poet feel during the storm? → A: _warm and comfortable_
  - `[Sect [1] | causal relationship | implicit]` Q: Why would people outside get wet? → A: _because there was a rain storm_
  - `[Sect [2] | character | explicit]` Q: Who came to the poet's door? → A: _a child_
  - `[Sect [2] | action | explicit]` Q: What did the child say while knocking? → A: _let me in, let me in_
  - `[Sect [2] | causal relationship | implicit]` Q: Why did the boy ask to come inside? → A: _he was cold and wet_
- **Sample StorySparkQA Hooks (Real-World Commonsense Detours)**:
  - `[Sect 1 | concept: poet]` Q: What do poets do? → A: _Poets write poems._
  - `[Sect 2 | concept: warm]` Q: What is the opposite of warm? → A: _Cool._
  - `[Sect 3 | concept: arrow]` Q: What is an arrow? → A: _An arrow is a kind of primitive weapon._
