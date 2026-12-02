import { query, MOCK_SIZE } from "./db";

// ---------------------------------------------------------------------------
// Question banks that read from `ctet_questions`, the table that keeps every
// parsed Excel row so the import stays auditable. Only rows that survived
// parsing are ever shown, and questions repeated across years are collapsed
// on `qkey`.
//
// One table, several exams: the parser stamps each row with an `exam_id`, so
// CTET's papers and the UP TGT/PGT subject banks (Hindi, English, General
// Studies) live side by side here while staying completely separate on screen.
// ---------------------------------------------------------------------------

import { subjectNameHi } from "./subjects";
import { listMpTopics, groupMpTopics, getMpMockQuestions } from "./mp-police";
import { bi } from "./site-lang";

const USABLE = "is_gradable AND NOT is_duplicate_file";
const DEDUP = "COALESCE(qkey, 'id:' || id)";

const QUESTION_COLS =
  "question, option_a, option_b, option_c, option_d, correct, explanation";

// Subjects appear in the order a real paper runs them; anything unrecognised
// falls to the end rather than disappearing.
const SUBJECT_ORDER = [
  "child-development-pedagogy",
  "hindi",
  "english",
  "sanskrit",
  "mathematics",
  "environmental-studies",
  "mathematics-science",
  "social-studies",
];

/**
 * Hindi is organised by source workbook rather than by subject: each Excel
 * sheet is one literature topic. Files not listed here still show up, labelled
 * from their filename, so a new workbook is never silently lost.
 */
const HINDI_TOPICS = [
  { id: "adikal", name: "Adikal", nameHi: "आदिकाल", files: ["Adikal_PYQ_Extraction.xlsx"] },
  { id: "bhaktikal", name: "Bhaktikal", nameHi: "भक्तिकाल", files: ["Bhaktikal_PYQ_extraction.xlsx"] },
  { id: "ritikaal", name: "Ritikaal", nameHi: "रीतिकाल", files: ["Ritikaal_PYQ_Extraction.xlsx"] },
  {
    id: "kaal-vibhajan",
    name: "Kaal Vibhajan",
    nameHi: "नामकरण एवं काल-विभाजन",
    files: ["Hindi_Sahitya_ka_Itihas_Kaal_Vibhajan.xlsx"],
  },
  {
    id: "kahani",
    name: "Kahani",
    nameHi: "कहानी",
    files: ["Hindi_Kahani_PYQ.xlsx", "Hindi_Kahani_MCQ_Q993-Q1310.xlsx"],
  },
  { id: "upanyas", name: "Upanyas", nameHi: "उपन्यास", files: ["hindi_upanyas_mcq.xlsx"] },
  { id: "nibandh", name: "Nibandh", nameHi: "निबंध", files: ["Hindi_Nibandh_PYQ.xlsx"] },
  {
    id: "natak-ekanki",
    name: "Natak evam Ekanki",
    nameHi: "नाटक एवं एकांकी",
    files: ["CTET_Hindi_Natak_Ekanki.xlsx"],
  },
  {
    id: "gadya-vikas",
    name: "Gadya Vikas",
    nameHi: "गद्य साहित्य का विकास",
    files: ["CTET_Hindi_Gadya_Vikas.xlsx"],
  },
  { id: "atmakatha", name: "Atmakatha", nameHi: "आत्मकथा", files: ["Atmakatha_PYQ.xlsx"] },
  { id: "jeevani", name: "Jeevani", nameHi: "जीवनी", files: ["HINDI_Jeewani_PYQ.xlsx"] },
  {
    id: "anya-gadya-vidhayein",
    name: "Anya Gadya Vidhayein",
    nameHi: "अन्य गद्य विधाएँ",
    files: ["anya_gadya_vidhaayein_PYQ.xlsx"],
  },
  { id: "aalochana", name: "Aalochana", nameHi: "आलोचना", files: ["Aalochana_PYQ.xlsx"] },
  { id: "ras", name: "Ras evam Kavyashastra", nameHi: "रस एवं काव्यशास्त्र", files: ["Ras_Kavyashastra_PYQ.xlsx"] },
  { id: "alankar", name: "Alankar", nameHi: "अलंकार", files: ["Alankar_PYQ_Q691-851.xlsx"] },
  {
    id: "chhand",
    name: "Chhand",
    nameHi: "छंद",
    files: ["Bhartiya_Pashchatya_Kavyashastra_Chhand.xlsx"],
  },
  { id: "bhasha-vigyan", name: "Bhasha Vigyan", nameHi: "भाषा विज्ञान", files: ["Bhasha_Vigyan_PYQ.xlsx"] },
  {
    id: "patra-patrika",
    name: "Patra-Patrika evam Puraskar",
    nameHi: "पत्र-पत्रिका एवं पुरस्कार",
    files: ["Hindi_Patra_Patrika_evam_Puraskar_PYQ.xlsx"],
  },

  // Vyakaran, in the order the grammar syllabus runs: letters and words first,
  // then word formation, then vocabulary, then sentence-level topics.
  {
    id: "varn-varnmala",
    name: "Varn evam Varnmala",
    nameHi: "वर्ण एवं वर्णमाला",
    files: ["Vyakaran_Varn_aur_Varnmala.xlsx"],
  },
  {
    id: "sanjna-avyay",
    name: "Sanjna se Avyay tak",
    nameHi: "संज्ञा से अव्यय तक",
    files: ["Vyakaran_Sanjna_se_Avyay_tak.xlsx"],
  },
  { id: "ling", name: "Ling", nameHi: "लिंग", files: ["5-VYAKARAN_Ling_Chapter4.xlsx"] },
  { id: "vachan", name: "Vachan", nameHi: "वचन", files: ["5-Vyakaran-Vachan.xlsx"] },
  { id: "karak", name: "Karak", nameHi: "कारक", files: ["Karak_Vyakaran.xlsx"] },
  { id: "sandhi", name: "Sandhi", nameHi: "संधि", files: ["Sandhi_Questions.xlsx"] },
  { id: "samas", name: "Samas", nameHi: "समास", files: ["Vyakaran_Samas.xlsx"] },
  {
    id: "upsarg-pratyay",
    name: "Upsarg evam Pratyay",
    nameHi: "उपसर्ग एवं प्रत्यय",
    files: ["Upsarg_Pratyay_YCT.xlsx"],
  },
  {
    id: "tatsam-tadbhav",
    name: "Tatsam, Tadbhav evam Sankar",
    nameHi: "तत्सम, तद्भव एवं संकर",
    files: ["Vyakaran_Tadbhav_Tatsam_Sankar.xlsx"],
  },
  {
    id: "paryayvachi-shabd-yugm",
    name: "Paryayvachi, Ekarthi, Anekarthi evam Shabd-Yugm",
    nameHi: "पर्यायवाची, एकार्थी, अनेकार्थी एवं शब्द-युग्म",
    files: ["Vyakaran_Paryayvachi_Ekarthi_Anekarthi_ShabdYugm.xlsx"],
  },
  { id: "vilom", name: "Vilom", nameHi: "विलोम", files: ["Vilom_Vyakaran.xlsx"] },
  {
    id: "vartani-vakya-shuddhi",
    name: "Vartani, Vakya-Shuddhi evam Vakyansh",
    nameHi: "वर्तनी, वाक्य-शुद्धीकरण एवं वाक्यांश",
    files: ["VYAKARAN_Vartni_Vakya_Shudhikaran_Vakyansh.xlsx"],
  },
  {
    id: "muhavare-lokoktiyan",
    name: "Muhavare evam Lokoktiyan",
    nameHi: "मुहावरे एवं लोकोक्तियाँ",
    files: ["13-Vyakaran_Muhavare_and_Lokokti.xlsx"],
  },

  {
    id: "sanskrit-vyakaran",
    name: "Sanskrit Vyakaran",
    nameHi: "संस्कृत व्याकरण",
    files: ["Sanskrit_Vyakaran_YCT.xlsx"],
  },
  {
    id: "sanskrit-sahitya",
    name: "Sanskrit Sahitya",
    nameHi: "संस्कृत साहित्य",
    files: ["Sanskrit_Sahitya_Questions.xlsx"],
  },

  {
    id: "hindi-shikshan-patrakarita",
    name: "Hindi Shikshan evam Patrakarita",
    nameHi: "हिन्दी शिक्षण एवं पत्रकारिता",
    files: ["Vyakaran_Ch14_Hindi_Shikshan_Patrakarita.xlsx"],
  },
  { id: "vividh", name: "Vividh", nameHi: "विविध", files: ["Vividh_Chapter12.xlsx"] },
];

/**
 * The syllabus units the Hindi topics sit under, in syllabus order. Topics are
 * listed by id; one that has no questions loaded yet is simply skipped, and a
 * topic named in no unit still gets shown under "Other topics" rather than
 * being dropped.
 */
const HINDI_UNITS = [
  {
    id: "sahitya-itihas",
    name: "Hindi Sahitya ka Itihas",
    nameHi: "हिन्दी साहित्य का इतिहास",
    topics: ["kaal-vibhajan", "adikal", "bhaktikal", "ritikaal"],
  },
  {
    id: "gadya-itihas",
    name: "Hindi Gadya Sahitya ka Itihas",
    nameHi: "हिन्दी गद्य साहित्य का इतिहास",
    topics: [
      "gadya-vikas",
      "natak-ekanki",
      "upanyas",
      "kahani",
      "nibandh",
      "aalochana",
      "atmakatha",
      "jeevani",
      "anya-gadya-vidhayein",
      "patra-patrika",
    ],
  },
  {
    id: "kavyashastra",
    name: "Bhartiya evam Pashchatya Kavyashastra",
    nameHi: "भारतीय एवं पाश्चात्य काव्यशास्त्र",
    topics: ["ras", "chhand", "alankar"],
  },
  {
    id: "bhasha-vigyan",
    name: "Bhasha Vigyan",
    nameHi: "भाषा विज्ञान",
    topics: ["bhasha-vigyan"],
  },
  {
    id: "vyakaran",
    name: "Hindi Vyakaran",
    nameHi: "हिन्दी व्याकरण",
    topics: [
      "varn-varnmala",
      "sanjna-avyay",
      "ling",
      "vachan",
      "karak",
      "sandhi",
      "samas",
      "upsarg-pratyay",
      "tatsam-tadbhav",
      "paryayvachi-shabd-yugm",
      "vilom",
      "vartani-vakya-shuddhi",
      "muhavare-lokoktiyan",
    ],
  },
  {
    id: "sanskrit",
    name: "Sanskrit",
    nameHi: "संस्कृत",
    topics: ["sanskrit-vyakaran", "sanskrit-sahitya"],
  },
  {
    id: "shikshan-vividh",
    name: "Hindi Shikshan, Patrakarita evam Vividh",
    nameHi: "हिन्दी शिक्षण, पत्रकारिता एवं विविध",
    topics: ["hindi-shikshan-patrakarita", "vividh"],
  },
];

/**
 * English follows the printed index of the UP TGT/PGT English common guide
 * ("UP TGT-PGT English syllabus index.pdf" in the repo root): four sections
 * hold six units, and the units hold 38 numbered chapters. Each Excel workbook
 * is one chapter, so a topic here is named for the chapter it covers rather
 * than for the workbook it came from. A workbook listed nowhere below still
 * shows up under "Other topics", so a new one is never silently lost.
 */
const ENGLISH_TOPICS = [
  // Unit 1 — Reading Comprehension.
  {
    id: "unseen-passage",
    name: "Unseen Passage",
    files: ["Comprehension_Questions.xlsx"],
    // The passages were not extracted, only the questions on them, so these
    // cannot stand alone inside a mixed full-length paper.
    noFullMock: true,
  },

  // Unit 2 — Grammar (chapters 2-8). One workbook covers chapters 2 and 3
  // together, and chapter 8 (English usage) spans several.
  {
    id: "parts-of-speech-tenses",
    name: "Parts of Speech & Tenses",
    files: ["Tense_and_Parts_of_Speech.xlsx"],
  },
  { id: "narration", name: "Narration", files: ["Direct_Indirect_Narration_Questions.xlsx"] },
  { id: "preposition-usage", name: "Preposition Usage", files: ["Preposition_Questions.xlsx"] },
  {
    id: "transformation-of-sentences",
    name: "Transformation of Sentences",
    files: ["Active_Passive_Voice_Questions.xlsx"],
  },
  { id: "clause-analysis", name: "Clause Analysis", files: ["Clause_Analysis.xlsx"] },
  { id: "common-errors", name: "Common Errors", files: ["Common_Error_Questions.xlsx"] },
  {
    id: "correct-sentence-usage",
    name: "Correct Sentence Usage",
    files: ["find_correct_sentence.xlsx"],
  },
  {
    id: "sentence-arrangement",
    name: "Sentence Arrangement",
    files: ["Sentence_Arrangement.xlsx"],
  },
  {
    id: "fill-in-the-blanks",
    name: "Fill in the Blanks",
    files: ["Fill_in_the_Blanks_Questions.xlsx"],
  },
  {
    id: "miscellaneous-rules",
    name: "Miscellaneous Rules",
    files: ["Miscellaneous_Rules_Questions.xlsx"],
  },

  // Unit 3 — Language Skills (chapters 9-12).
  { id: "spelling", name: "Spelling", files: ["Spelling_Questions.xlsx"] },
  { id: "punctuation", name: "Punctuation", files: ["Punctuation_Questions.xlsx"] },
  { id: "synonyms", name: "Synonyms", files: ["Synonyms_Questions.xlsx"] },
  { id: "antonyms", name: "Antonyms", files: ["Antonyms_Questions.xlsx"] },
  {
    id: "one-word-substitution",
    name: "One Word Substitution",
    files: ["One_Word_Substitution.xlsx"],
  },
  { id: "idioms-phrases", name: "Idioms & Phrases", files: ["Idioms_Questions.xlsx"] },
  { id: "phrasal-verbs", name: "Phrasal Verbs", files: ["Phrasal_Verbs.xlsx"] },

  // Unit 4 — Forms of Literature (chapters 13-17), all in one workbook.
  {
    id: "literary-forms-terms",
    name: "Literary Forms & Terms",
    files: ["Literary_Forms_and_Terms_Questions.xlsx"],
  },

  // Unit 5 — Figures of Speech (chapters 18-19) has no workbook extracted yet.

  // Unit 6 — Prescribed Authors, in the chapter order the guide prints them
  // (chapters 20-38). Two of the nineteen have no workbook yet: John Galsworthy
  // (chapter 23) and T. S. Eliot (chapter 31).
  { id: "shakespeare", name: "William Shakespeare", files: ["Shakespeare_PYQ_Extract.xlsx"] },
  { id: "milton", name: "John Milton", files: ["Milton_MCQ.xlsx"] },
  { id: "wordsworth", name: "William Wordsworth", files: ["William_Wordsworth_PYQ.xlsx"] },
  { id: "keats", name: "John Keats", files: ["John_Keats_MCQ.xlsx"] },
  { id: "shelley", name: "P. B. Shelley", files: ["Percy_Bysshe_Shelley_MCQs.xlsx"] },
  { id: "lamb", name: "Charles Lamb", files: ["Charles_Lamb_1775-1834.xlsx"] },
  { id: "dickens", name: "Charles Dickens", files: ["Charles_Dickens_1812-1870.xlsx"] },
  { id: "arnold", name: "Matthew Arnold", files: ["Matthew_Arnold_Questions.xlsx"] },
  { id: "tennyson", name: "Alfred Tennyson", files: ["Alfred_Lord_Tennyson_MCQs.xlsx"] },
  { id: "hardy", name: "Thomas Hardy", files: ["Thomas_Hardy_Questions.xlsx"] },
  { id: "kamala-das", name: "Kamala Das", files: ["Kamala_Das_1934-2009.xlsx"] },
  { id: "mulk-raj-anand", name: "Mulk Raj Anand", files: ["Mulk_Raj_Anand_MCQs.xlsx"] },
  { id: "nissim-ezekiel", name: "Nissim Ezekiel", files: ["Nissim_Ezekiel_MCQs.xlsx"] },
  { id: "frost", name: "Robert Frost", files: ["Robert_Lee_Frost_MCQ.xlsx"] },
  { id: "whitman", name: "Walt Whitman", files: ["Walt_Whitman_Questions.xlsx"] },
  { id: "hemingway", name: "Ernest Hemingway", files: ["Ernest_Hemingway_Questions.xlsx"] },
  { id: "faulkner", name: "William Faulkner", files: ["Faulkner_Questions.xlsx"] },
];

/**
 * The guide's six units, in syllabus order. `syllabusPart` is the section
 * heading the unit is printed under, and is shown beneath the unit name the way
 * the Hindi units show their roman name beneath the Devanagari one.
 */
const ENGLISH_UNITS = [
  {
    id: "reading-comprehension",
    name: "Reading Comprehension",
    syllabusPart: "Section I · Language & Grammar",
    topics: ["unseen-passage"],
  },
  {
    id: "grammar",
    name: "Grammar",
    syllabusPart: "Section I · Language & Grammar",
    topics: [
      "parts-of-speech-tenses",
      "narration",
      "preposition-usage",
      "transformation-of-sentences",
      "clause-analysis",
      "common-errors",
      "correct-sentence-usage",
      "sentence-arrangement",
      "fill-in-the-blanks",
      "miscellaneous-rules",
    ],
  },
  {
    id: "language-skills",
    name: "Language Skills",
    syllabusPart: "Section I · Language & Grammar",
    topics: [
      "spelling",
      "punctuation",
      "synonyms",
      "antonyms",
      "one-word-substitution",
      "idioms-phrases",
      "phrasal-verbs",
    ],
  },
  {
    id: "forms-of-literature",
    name: "Forms of Literature",
    syllabusPart: "Section II · Forms of Literature",
    topics: ["literary-forms-terms"],
  },
  {
    id: "prescribed-authors",
    name: "Prescribed Authors",
    syllabusPart: "Section IV · Authors & Works",
    topics: [
      "shakespeare",
      "milton",
      "wordsworth",
      "keats",
      "shelley",
      "lamb",
      "dickens",
      "arnold",
      "tennyson",
      "hardy",
      "kamala-das",
      "mulk-raj-anand",
      "nissim-ezekiel",
      "frost",
      "whitman",
      "hemingway",
      "faulkner",
    ],
  },
];

/**
 * Sanskrit for UP TGT/PGT, in the order the syllabus runs: grammar, literature
 * and metre, philosophy and dharmashastra, linguistics/scripts/translation, and
 * pedagogy. Most workbooks live in `cet/sanskrit` (exam_id 'sanskrit'); the two
 * older Sanskrit workbooks loaded with the Hindi bank are borrowed by file name
 * (see `alsoFiles` on the section), so all the Sanskrit content shows up here.
 */
const SANSKRIT_BORROWED = ["Sanskrit_Vyakaran_YCT.xlsx", "Sanskrit_Sahitya_Questions.xlsx"];

const SANSKRIT_TOPICS = [
  {
    id: "vyakaran",
    name: "Sanskrit Grammar",
    nameHi: "संस्कृत व्याकरण",
    files: ["Sanskrit_Vyakaran_YCT.xlsx"],
  },
  {
    id: "vividh-vyakaran",
    name: "Miscellaneous Grammar",
    nameHi: "विविध व्याकरण",
    files: ["Vividh_Vyakaran_Questions.xlsx"],
  },
  { id: "mahabhashya", name: "Mahabhashya", nameHi: "महाभाष्य", files: ["Mahabhashya_Questions.xlsx"] },
  {
    id: "sahitya",
    name: "Sanskrit Literature",
    nameHi: "संस्कृत साहित्य",
    files: ["Sanskrit_Sahitya_Questions.xlsx"],
  },
  { id: "chhand", name: "Chhand (Metre)", nameHi: "छन्द", files: ["Chhand_Questions.xlsx"] },
  {
    id: "darshan-gita",
    name: "Darshan & Bhagavad Gita",
    nameHi: "दर्शन एवं भगवद्गीता",
    files: ["Darshan_ya_Bhagwat_Geeta_Questions.xlsx"],
  },
  {
    id: "dharmshastra",
    name: "Dharmashastra, Arthashastra & Smritis",
    nameHi: "धर्मशास्त्र, अर्थशास्त्र एवं स्मृतियाँ",
    files: ["Dharmshastra-Arthshastra-Smritiyan.xlsx"],
  },
  {
    id: "bhasha-vigyan",
    name: "Linguistics",
    nameHi: "भाषा विज्ञान",
    files: ["Bhasha_Vigyan_MCQ.xlsx"],
  },
  {
    id: "shilalekh-lipi",
    name: "Inscriptions & Scripts",
    nameHi: "शिलालेख एवं लिपि",
    files: ["Shilalekh_Lipi_Questions.xlsx"],
  },
  {
    id: "shuddh-vakya-anuvad",
    name: "Correct Sentences & Translation",
    nameHi: "शुद्ध वाक्य एवं अनुवाद",
    files: ["Shuddh_vakya_and_anuvad_questions.xlsx"],
  },
  {
    id: "shikshan-computer",
    name: "Sanskrit Teaching & Computers",
    nameHi: "संस्कृत शिक्षण एवं कम्प्यूटर",
    files: ["Sanskrit_Shikshan_Computer_Questions.xlsx"],
  },
];

const SANSKRIT_UNITS = [
  {
    id: "vyakaran",
    name: "Grammar",
    nameHi: "व्याकरण",
    topics: ["vyakaran", "vividh-vyakaran", "mahabhashya"],
  },
  {
    id: "sahitya",
    name: "Literature & Metre",
    nameHi: "साहित्य एवं छन्द",
    topics: ["sahitya", "chhand"],
  },
  {
    id: "darshan",
    name: "Philosophy & Dharmashastra",
    nameHi: "दर्शन एवं धर्मशास्त्र",
    topics: ["darshan-gita", "dharmshastra"],
  },
  {
    id: "bhasha",
    name: "Linguistics, Scripts & Translation",
    nameHi: "भाषा विज्ञान, लिपि एवं अनुवाद",
    topics: ["bhasha-vigyan", "shilalekh-lipi", "shuddh-vakya-anuvad"],
  },
  {
    id: "shikshan",
    name: "Teaching Methods",
    nameHi: "शिक्षण विधियाँ",
    topics: ["shikshan-computer"],
  },
];

/**
 * Economics for UP TGT/PGT (`cet/economics`, exam_id 'economics'), arranged by
 * the subject index ("Arthshastra (Economics) Index"): four TGT-level units,
 * then six PGT-level ones, each listing its topics in order. Most topics are a
 * workbook of their own. The rest are sections inside a chapter workbook (the
 * Phillips curve inside inflation, the Finance Commission inside public debt,
 * …); build_ctet_data.py tags each row of such a workbook with its index topic
 * in `part`, and the topic takes those rows.
 *
 * Nine chapters the index does not name are kept, not dropped: the three
 * public-finance ones (theory of public finance, public goods, budget) after
 * the index's own topics in the public-finance unit, whose title they fall
 * under, and the micro-theory chapters and the theory of employment in
 * Miscellaneous. Two chapters were exported twice; the '(1)' files are the
 * proofread passes and the others are flagged as duplicates in the parser.
 */
const ECO = {
  mudraSfiti: "Mudra_Sfiti_Money_Inflation.xlsx",
  maudrikNiti: "Maudrik_niti_Monetary_Policy.xlsx",
  vyapar: "Antarrashtriya_vyapar_ke_siddhant_Theory_of_International_Trade.xlsx",
  vinimay: "Videshi_Vinimay_Dare_Foreign_Exchange_Rate.xlsx",
  vikas: "Arthik_vikas_evam_samvriddhi.xlsx",
  audhyogik: "Audhyogik_niti_Industrial_Policy (1).xlsx",
  kararopan: "Kararopan_ke_Siddhant_Theory_of_Taxation.xlsx",
  rin: "Sarvajanik_Rin_Public_Debt.xlsx",
  jansankhya: "Jansankhya_and_Jansankhya_niti.xlsx",
  sankhyiki: "Sankhyaki_Arth_and_Mahatva.xlsx",
};

/** A topic that is one index heading's share of a split workbook. */
const ecoPart = (id, name, nameHi, file) => ({ id, name, nameHi, files: [file], parts: [nameHi] });

const ECONOMICS_TOPICS = [
  // TGT 1 — मुद्रा एवं अन्तर्राष्ट्रीय व्यापार
  {
    id: "mudra-mulya",
    name: "Value of Money and Measurement",
    nameHi: "मुद्रा का मूल्य एवं माप",
    files: ["Mudra_ka_mulya_and_maap.xlsx"],
  },
  {
    id: "mudra-parimaan",
    name: "Quantity Theory of Money",
    nameHi: "मुद्रा परिमाण सिद्धांत",
    files: ["Mudra_parimaan_siddhant_Quantity_theory_of_money.xlsx"],
  },
  ecoPart("mudra-sfiti", "Money Inflation", "मुद्रा स्फीति", ECO.mudraSfiti),
  ecoPart("kendriya-vanijyik-bank", "Central and Commercial Bank", "केन्द्रीय एवं वाणिज्यिक बैंक", ECO.maudrikNiti),

  // TGT 2 — अन्तर्राष्ट्रीय व्यापार
  ecoPart("antarrashtriya-vyapar", "Theory of International Trade", "अन्तर्राष्ट्रीय व्यापार के सिद्धांत", ECO.vyapar),
  ecoPart("videshi-vinimay", "Foreign Exchange Rate", "विदेशी विनिमय दरें", ECO.vinimay),
  {
    id: "bhugtan-santulan",
    name: "Balance of Payment",
    nameHi: "भुगतान संतुलन",
    files: ["Bhugtan_Santulan_Balance_of_Payment.xlsx"],
  },

  // TGT 3 — भारतीय अर्थव्यवस्था एवं आर्थिक विकास
  ecoPart("panchvarshiya-yojanayen", "Five Year Plans", "पंचवर्षीय योजनाएँ", ECO.vikas),
  { id: "rashtriya-aay", name: "National Income", nameHi: "राष्ट्रीय आय", files: ["Rashtriya_Aay_National_Income.xlsx"] },
  {
    id: "garibi-berojgari",
    name: "Poverty and Unemployment",
    nameHi: "गरीबी एवं बेरोजगारी",
    files: ["Garibi_evam_berojgari.xlsx"],
  },
  {
    id: "krishi-gramin-vikas",
    name: "Agriculture, Rural Development and Food Management",
    nameHi: "कृषि, ग्रामीण विकास एवं खाद्य प्रबंधन",
    files: ["Krishi_gramin_vikas_and_khadya_prabandhan.xlsx"],
  },

  // TGT 4 — औद्योगीकरण की समस्यायें. The index prints the second heading as
  // "मुख्य, लघु एवं मध्यम उद्योग"; its English, "Micro, small and medium",
  // shows "मुख्य" is a slip for "सूक्ष्म".
  ecoPart("audhyogik-niti", "Industrial Policy", "औद्योगिक नीति", ECO.audhyogik),
  ecoPart("msme", "Micro, Small and Medium Enterprises", "सूक्ष्म, लघु एवं मध्यम उद्योग", ECO.audhyogik),

  // PGT 1 — लोक वित्त एवं सार्वजनिक ऋण, then the public-finance chapters the
  // index does not name.
  ecoPart("kararopan", "Theory of Taxation", "करारोपण के सिद्धांत", ECO.kararopan),
  ecoPart("karon-ka-vargikaran", "Classification of Taxes", "करों का वर्गीकरण", ECO.kararopan),
  ecoPart("sarvajanik-rin", "Public Debt", "सार्वजनिक ऋण", ECO.rin),
  ecoPart("vitt-aayog", "Finance Commission", "वित्त आयोग", ECO.rin),
  { id: "lok-vitt", name: "Theory of Public Finance", nameHi: "लोक वित्त के सिद्धांत", files: ["Lok_vitt_ke_Siddhant.xlsx"] },
  {
    id: "niji-sarvajanik-vastuen",
    name: "Private and Public Goods",
    nameHi: "निजी एवं सार्वजनिक वस्तुएँ",
    files: ["Niji_evam_sarvajanik_vastuen_Private_and_Public_Goods.xlsx"],
  },
  {
    id: "bajat",
    name: "Budget and Economic Survey",
    nameHi: "बजट एवं आर्थिक समीक्षा",
    files: ["Bajat_evam_Arthik_Samiksha_Budget_and_Economic_Survey (1).xlsx"],
  },

  // PGT 2 — मौद्रिक अर्थशास्त्र
  ecoPart("phillips-vakra", "Phillips Curve", "फिलिप्स वक्र", ECO.mudraSfiti),
  ecoPart("maudrik-niti", "Monetary Policy", "मौद्रिक नीति", ECO.maudrikNiti),
  {
    id: "maudrik-sansthayen",
    name: "Monetary Institution",
    nameHi: "मौद्रिक संस्थाएँ",
    files: ["Maudrik_Sansthayen_Monetary_Institution.xlsx"],
  },

  // PGT 3 — अन्तर्राष्ट्रीय अर्थशास्त्र
  ecoPart("vyapar-ki-sharten", "Terms of Trade", "व्यापार की शर्तें", ECO.vyapar),
  ecoPart("avmulyan", "Devaluation", "अवमूल्यन", ECO.vinimay),
  {
    id: "antarrashtriya-sansthayen",
    name: "International Institution",
    nameHi: "अन्तर्राष्ट्रीय संस्थाएँ",
    files: ["Antarrashtriya_sansthayen_International_Institution.xlsx"],
  },

  // PGT 4 — आर्थिक विकास एवं भारतीय अर्थव्यवस्था
  ecoPart("vikas-samvriddhi", "Economic Growth and Development", "आर्थिक विकास एवं संवृद्धि", ECO.vikas),
  {
    id: "vikas-siddhant",
    name: "Theory of Economic Growth",
    nameHi: "आर्थिक संवृद्धि के सिद्धांत",
    files: ["Arthik_samridhi_ke_siddhant.xlsx"],
  },
  ecoPart("jansankhya", "Population and Population Policy", "जनसंख्या एवं जनसंख्या नीति", ECO.jansankhya),
  ecoPart("jansankhya-siddhant", "Theory of Population", "जनसंख्या के सिद्धांत", ECO.jansankhya),

  // PGT 5 — सांख्यिकी
  ecoPart("sankhyiki", "Statistics: Meaning and Importance", "सांख्यिकी: अर्थ एवं महत्व", ECO.sankhyiki),
  ecoPart("kendriya-pravritti", "Measures of Central Tendency", "केन्द्रीय प्रवृत्ति की मापें", ECO.sankhyiki),
  ecoPart("sah-sambandh", "Correlation", "सह सम्बन्ध", ECO.sankhyiki),

  // PGT 6 — विविध, then the theory chapters the index does not name.
  { id: "vividh", name: "Miscellaneous", nameHi: "विविध", files: ["Vividh_Miscellaneous.xlsx"] },
  {
    id: "paribhasha-prakriti",
    name: "Definition and Nature of Economics",
    nameHi: "अर्थशास्त्र की परिभाषा एवं प्रकृति",
    files: ["Arthshastra_ki_paribhasha_and_prakriti.xlsx"],
  },
  {
    id: "upbhokta-vyavhar",
    name: "Theory of Consumer Behaviour",
    nameHi: "उपभोक्ता व्यवहार के सिद्धांत",
    files: ["Upbhokta_ke_vyavhar_ke_siddhant.xlsx"],
  },
  {
    id: "maang-vishleshan",
    name: "Demand Analysis",
    nameHi: "माँग विश्लेषण",
    files: ["Maang_vishleshan_Demand_Analysis.xlsx"],
  },
  {
    id: "utpadan-falan",
    name: "Production Function and Laws of Production",
    nameHi: "उत्पादन फलन तथा उत्पादन के नियम",
    files: ["Utpadan_falan_tatha_utpadan_ke_niyam.xlsx"],
  },
  {
    id: "vitaran",
    name: "Theory of Distribution",
    nameHi: "वितरण के सिद्धांत",
    files: ["Vitaran_ke_Siddhant_Theory_of_Distribution.xlsx"],
  },
  { id: "rojgar", name: "Theory of Employment", nameHi: "रोजगार के सिद्धांत", files: ["Rojgar_ke_Siddhant.xlsx"] },
];

/**
 * The full mocks were drawn — and reviewed — on the chapter layout Economics
 * had before the index: whole workbooks, in these nine units. They keep
 * drawing from it (see `fullMockLayout`), so arranging the page by the index
 * moved no question in any paper.
 */
const ECONOMICS_FULL_MOCK_UNITS = [
  ["vyashti", ["paribhasha-prakriti", "upbhokta-vyavhar", "maang-vishleshan", "utpadan-falan", "vitaran"]],
  ["samashti", ["rashtriya-aay", "rojgar"]],
  ["mudra-banking", ["mudra-mulya", "mudra-parimaan", "mudra-sfiti", "maudrik-sansthayen", "maudrik-niti"]],
  ["antarrashtriya", ["antarrashtriya-vyapar", "bhugtan-santulan", "videshi-vinimay", "antarrashtriya-sansthayen"]],
  ["lok-vitt", ["lok-vitt", "niji-sarvajanik-vastuen", "kararopan", "sarvajanik-rin", "bajat"]],
  ["vikas", ["vikas-siddhant", "vikas-samvriddhi"]],
  ["bhartiya-arthvyavastha", ["jansankhya", "garibi-berojgari", "krishi-gramin-vikas", "audhyogik-niti"]],
  ["sankhyiki", ["sankhyiki"]],
  ["vividh", ["vividh"]],
];
const ECONOMICS_FULL_MOCK_TOPIC_IDS = new Set(ECONOMICS_FULL_MOCK_UNITS.flatMap(([, ids]) => ids));
const ECONOMICS_FULL_MOCK_LAYOUT = {
  // Same ids (they seed each topic's shuffle) and workbooks, taken whole.
  topics: ECONOMICS_TOPICS.filter((t) => ECONOMICS_FULL_MOCK_TOPIC_IDS.has(t.id)).map(
    ({ parts, ...t }) => t
  ),
  groups: ECONOMICS_FULL_MOCK_UNITS.map(([id, topics]) => ({ id, name: id, topics })),
};

/** The index's two levels; each unit below names the one it is printed under. */
const ECONOMICS_DIVISIONS = [
  { id: "tgt", name: "Part 1: TGT Level", nameHi: "भाग 1: TGT स्तर" },
  { id: "pgt", name: "Part 2: PGT Level", nameHi: "भाग 2: PGT स्तर" },
];

const ECONOMICS_UNITS = [
  {
    id: "tgt-mudra",
    division: "tgt",
    name: "Money and International Trade",
    nameHi: "मुद्रा एवं अन्तर्राष्ट्रीय व्यापार",
    topics: ["mudra-mulya", "mudra-parimaan", "mudra-sfiti", "kendriya-vanijyik-bank"],
  },
  {
    id: "tgt-antarrashtriya-vyapar",
    division: "tgt",
    name: "International Trade",
    nameHi: "अन्तर्राष्ट्रीय व्यापार",
    topics: ["antarrashtriya-vyapar", "videshi-vinimay", "bhugtan-santulan"],
  },
  {
    id: "tgt-bhartiya-arthvyavastha",
    division: "tgt",
    name: "Indian Economy and Economic Development",
    nameHi: "भारतीय अर्थव्यवस्था एवं आर्थिक विकास",
    topics: ["panchvarshiya-yojanayen", "rashtriya-aay", "garibi-berojgari", "krishi-gramin-vikas"],
  },
  {
    id: "tgt-audhyogikaran",
    division: "tgt",
    name: "Problems of Industrialization",
    nameHi: "औद्योगीकरण की समस्यायें",
    topics: ["audhyogik-niti", "msme"],
  },
  {
    id: "pgt-lok-vitt",
    division: "pgt",
    name: "Public Finance and Public Debt",
    nameHi: "लोक वित्त एवं सार्वजनिक ऋण",
    topics: [
      "kararopan",
      "karon-ka-vargikaran",
      "sarvajanik-rin",
      "vitt-aayog",
      "lok-vitt",
      "niji-sarvajanik-vastuen",
      "bajat",
    ],
  },
  {
    id: "pgt-maudrik",
    division: "pgt",
    name: "Monetary Economics",
    nameHi: "मौद्रिक अर्थशास्त्र",
    topics: ["phillips-vakra", "maudrik-niti", "maudrik-sansthayen"],
  },
  {
    id: "pgt-antarrashtriya",
    division: "pgt",
    name: "International Economics",
    nameHi: "अन्तर्राष्ट्रीय अर्थशास्त्र",
    topics: ["vyapar-ki-sharten", "avmulyan", "antarrashtriya-sansthayen"],
  },
  {
    id: "pgt-vikas",
    division: "pgt",
    name: "Economic Development and Indian Economy",
    nameHi: "आर्थिक विकास एवं भारतीय अर्थव्यवस्था",
    topics: ["vikas-samvriddhi", "vikas-siddhant", "jansankhya", "jansankhya-siddhant"],
  },
  {
    id: "pgt-sankhyiki",
    division: "pgt",
    name: "Statistics",
    nameHi: "सांख्यिकी",
    topics: ["sankhyiki", "kendriya-pravritti", "sah-sambandh"],
  },
  {
    id: "pgt-vividh",
    division: "pgt",
    name: "Miscellaneous",
    nameHi: "विविध",
    topics: [
      "vividh",
      "paribhasha-prakriti",
      "upbhokta-vyavhar",
      "maang-vishleshan",
      "utpadan-falan",
      "vitaran",
      "rojgar",
    ],
  },
];

/**
 * General Studies follows the board's printed GS syllabus ("UP TGT-PGT GS
 * Syllabus Main heading.pdf" and "…Details.pdf" in the repo root): ten numbered
 * units, each with its own bullets. A topic here is named for the syllabus
 * bullet it answers, not for the workbook it came from — several booklets cover
 * more than one unit, so a topic may be one workbook narrowed to the chapters
 * (`part`) or sections (`subject_name`) that belong to its unit. A workbook
 * listed nowhere below still shows up under "Other topics", so a new one is
 * never silently lost.
 *
 * Two banks are declared but carry nothing usable yet and so never reach the
 * page: the environment booklet's extraction stored no question text at all,
 * and the population booklet's source PDF prints no answer key.
 */
const GS_TOPICS = [
  // Unit 1 — समसामयिकी. No current-affairs bank exists yet. The UP general
  // knowledge bank sits here because the unit's third bullet, "उत्तर प्रदेश से
  // जुड़ी राज्यस्तरीय घटनाएँ (योजनाएँ, पुरस्कार, नियुक्तियाँ)", is the only
  // place the printed syllabus asks for state-level material.
  {
    id: "up-samanya-gyan",
    name: "UP General Knowledge",
    nameHi: "उत्तर प्रदेश सामान्य ज्ञान",
    files: ["UP_Samanya_Gyan_Questions (1).xlsx"],
  },

  // Unit 2 — भारतीय इतिहास एवं स्वतंत्रता आन्दोलन. One topic per period, which
  // is exactly the three bullets the syllabus prints, and exactly the three
  // booklets that were extracted.
  {
    id: "ancient-history",
    name: "Ancient India",
    nameHi: "प्राचीन भारत",
    files: ["Ancient_History_Questions.xlsx"],
  },
  {
    id: "medieval-history",
    name: "Medieval India",
    nameHi: "मध्यकालीन भारत",
    files: ["Medieval_History_Questions.xlsx"],
    // The booklet was OCR'd from a scan: stray Latin ("eel", "fear!"), years
    // that lost their first digit ("527 ई."), options with digits missing, and
    // answer letters that do not match their own explanation. Full mocks take
    // only these Excel rows, each read and checked by hand.
    fullMockRows: [
      14, 15, 54, 57, 59, 89, 91, 103, 145, 228, 248, 263, 279, 283, 308, 309,
      366, 367, 379, 449, 452, 463, 464, 474, 494, 495, 498, 500, 533, 534, 536,
      539, 540, 545, 548, 571, 577, 585, 623, 624, 631, 640, 647, 651, 671, 694,
    ],
  },
  {
    id: "modern-history",
    name: "Modern India & National Movement",
    nameHi: "आधुनिक भारत एवं राष्ट्रीय आंदोलन",
    files: ["Adhunik_Bharat_Question_Bank.xlsx"],
  },

  // Unit 3 — भारतीय संविधान एवं राजव्यवस्था. The booklet is split into two
  // printing runs rather than into topics, so its four syllabus bullets cannot
  // be separated and the unit stays one topic.
  {
    id: "samvidhan",
    name: "Constitution & Polity",
    nameHi: "भारतीय संविधान एवं राज्यव्यवस्था",
    files: ["Bhartiya_Samvidhan_Questions.xlsx"],
  },

  // Unit 4 — भारतीय अर्थव्यवस्था. The economy workbook labels its rows by the
  // exam each question came from, not by topic, so it stays whole; agriculture,
  // commerce and trade came as a booklet of its own.
  {
    id: "arthvyavastha",
    name: "Indian Economy",
    nameHi: "भारतीय अर्थव्यवस्था",
    files: ["Indian_Economy_Questions.xlsx"],
  },
  {
    id: "krishi-vanijya",
    name: "Agriculture, Commerce & Trade",
    nameHi: "कृषि, वाणिज्य एवं व्यापार",
    files: ["Krishi_Vanijya_Vyapar_Questions.xlsx"],
  },

  // Unit 5 — भारत का सामान्य भूगोल एवं जनसंख्या. The geography booklet's
  // chapters (`part`) are sorted into the unit's three bullets — भौतिक भूगोल,
  // आर्थिक भूगोल, जनसंख्या. Its longest chapter is printed as one loose
  // "General Knowledge" run, so those rows are placed by the finer heading each
  // one carries (`subject_name`) instead; national parks are the exception and
  // go to unit 7, which names them.
  {
    id: "bhautik-bhugol",
    name: "Physical Geography",
    nameHi: "भौतिक भूगोल",
    files: ["Bharat_ka_Bhugol_Questions.xlsx"],
    parts: [
      "General Introduction",
      "Drainage System",
      "Climate / Monsoon & Rainfall",
      "Soil",
      "Forest & Vegetation",
    ],
    subjects: ["प्रमुख झीलें", "जल प्रपात"],
  },
  {
    id: "arthik-bhugol",
    name: "Economic Geography",
    nameHi: "आर्थिक भूगोल",
    files: ["Bharat_ka_Bhugol_Questions.xlsx"],
    parts: [
      "Mineral Resources",
      "Energy Resources",
      "Transportation",
      "Irrigation & Multipurpose Projects",
    ],
    subjects: [
      "नदी घाटी परियोजनाएँ",
      "प्रमुख उद्योग",
      "प्रमुख हवाई अड्डे",
      "तेल शोधनशालाएँ",
      "परमाणु संयंत्र",
      "ताप विद्युत संयंत्र",
      "अंतरिक्ष केन्द्र",
    ],
  },
  {
    id: "jansankhya",
    name: "Population & Tribes",
    nameHi: "जनसंख्या एवं जनजातियाँ",
    files: [
      "Bharat_ka_Bhugol_Questions.xlsx",
      "Bhartiya_Jansankhya_Questions.xlsx",
    ],
    parts: ["Tribes", "Bhartiya Jansankhya"],
  },
  {
    id: "anusandhan-sansthan",
    name: "Research Institutes & Plants",
    nameHi: "प्रमुख अनुसंधान संस्थान",
    files: ["Bharat_ka_Bhugol_Questions.xlsx"],
    parts: ["Major Research Institutes"],
  },
  {
    id: "bhugol-vividh",
    name: "Geography Miscellany",
    nameHi: "भूगोल — विविध",
    files: ["Bharat_ka_Bhugol_Questions.xlsx"],
    subjects: ["General Knowledge"],
  },

  // Unit 6 — सामान्य विज्ञान एवं प्रौद्योगिकी. The science booklet is printed
  // in four parts that land on the unit's four bullets exactly. Its part names
  // carry the Devanagari matra reordering the source PDF's text layer has
  // throughout, so they are matched here character for character.
  {
    id: "bhautik-vigyan",
    name: "Physics",
    nameHi: "भौतिक विज्ञान",
    files: ["Samanya_Vighyan_Questions.xlsx"],
    parts: ["भौविक विज्ञान (PHYSICS)"],
  },
  {
    id: "rasayan-vigyan",
    name: "Chemistry",
    nameHi: "रसायन विज्ञान",
    files: ["Samanya_Vighyan_Questions.xlsx"],
    parts: ["रसायन विज्ञान (Chemistry)"],
  },
  {
    id: "jeev-vigyan",
    name: "Biology",
    nameHi: "जीव विज्ञान",
    files: ["Samanya_Vighyan_Questions.xlsx"],
    parts: ["िीि विज्ञान (Biology)"],
  },
  {
    id: "praudyogiki",
    name: "Space & Defence Technology",
    nameHi: "अंतरिक्ष एवं रक्षा प्रौद्योगिकी",
    files: ["Samanya_Vighyan_Questions.xlsx"],
    parts: ["अं िररक्ष एिं रक्षा प्रौद्योविकी (Space & Defence Technology)"],
  },

  // Unit 7 — पर्यावरण एवं पारिस्थितिकी. The environment booklet is extracted
  // but unusable, so until it is re-parsed the unit is served by the national
  // parks chapter of the geography booklet — a bullet the syllabus prints here
  // ("वन्यजीव अभयारण्य एवं राष्ट्रीय उद्यान") rather than under geography.
  {
    id: "rashtriya-udyan",
    name: "Wildlife & National Parks",
    nameHi: "वन्यजीव अभयारण्य एवं राष्ट्रीय उद्यान",
    files: ["Bharat_ka_Bhugol_Questions.xlsx"],
    subjects: ["राष्ट्रीय उद्यान"],
  },
  {
    id: "paryavaran",
    name: "Environment & Ecology",
    nameHi: "पर्यावरण एवं पारिस्थितिकी",
    files: ["Environment_Ecology_Questions.xlsx"],
  },

  // Units 8 and 9 come out of one workbook: its भाग 2 is the computer and
  // internet terminology the syllabus lists as unit 8, and its भाग 1 is the
  // ICT applications listed as unit 9.
  {
    id: "computer-shabdavali",
    name: "Computer & Internet Terminology",
    nameHi: "कम्प्यूटर एवं इंटरनेट शब्दावली",
    files: ["ICT_Questions_Extracted.xlsx"],
    parts: ["भाग 2: सामान्य कंप्यूटर शब्दावली एवं UGC NET PYQs"],
  },
  {
    id: "ict",
    name: "ICT Applications",
    nameHi: "ICT के अनुप्रयोग",
    files: ["ICT_Questions_Extracted.xlsx"],
    parts: ["भाग 1: ICT के अनुप्रयोग"],
  },

  // Unit 10 — शैक्षिक प्रौद्योगिकी में विकास.
  {
    id: "shaikshik-praudyogiki",
    name: "Educational Technology",
    nameHi: "शैक्षिक प्रौद्योगिकी में विकास",
    files: ["Educational_Technology_Questions.xlsx"],
  },
];

/**
 * The ten GS syllabus units, in the order and under the names the syllabus
 * prints them. The section page numbers the units it shows, so while every unit
 * has questions the numbers on screen are the syllabus's own.
 */
const GS_UNITS = [
  {
    id: "samsamayiki",
    name: "Current Affairs",
    nameHi: "समसामयिकी",
    topics: ["up-samanya-gyan"],
  },
  {
    id: "itihas",
    name: "Indian History & Freedom Movement",
    nameHi: "भारतीय इतिहास एवं स्वतंत्रता आन्दोलन",
    topics: ["ancient-history", "medieval-history", "modern-history"],
  },
  {
    id: "rajvyavastha",
    name: "Constitution & Polity",
    nameHi: "भारतीय संविधान एवं राजव्यवस्था",
    topics: ["samvidhan"],
  },
  {
    id: "arthvyavastha",
    name: "Indian Economy",
    nameHi: "भारतीय अर्थव्यवस्था",
    topics: ["arthvyavastha", "krishi-vanijya"],
  },
  {
    id: "bhugol",
    name: "Geography of India & Population",
    nameHi: "भारत का सामान्य भूगोल एवं जनसंख्या",
    topics: [
      "bhautik-bhugol",
      "arthik-bhugol",
      "jansankhya",
      "anusandhan-sansthan",
      "bhugol-vividh",
    ],
  },
  {
    id: "vigyan-praudyogiki",
    name: "General Science & Technology",
    nameHi: "सामान्य विज्ञान एवं प्रौद्योगिकी",
    topics: ["bhautik-vigyan", "rasayan-vigyan", "jeev-vigyan", "praudyogiki"],
  },
  {
    id: "paryavaran",
    name: "Environment & Ecology",
    nameHi: "पर्यावरण एवं पारिस्थितिकी",
    topics: ["rashtriya-udyan", "paryavaran"],
  },
  {
    id: "computer",
    name: "Computer & Internet Terminology",
    nameHi: "कम्प्यूटर एवं इंटरनेट शब्दावली",
    topics: ["computer-shabdavali"],
  },
  {
    id: "ict",
    name: "Information & Communication Technology",
    nameHi: "ICT (सूचना एवं संचार प्रौद्योगिकी)",
    topics: ["ict"],
  },
  {
    id: "shaikshik-praudyogiki",
    name: "Developments in Educational Technology",
    nameHi: "शैक्षिक प्रौद्योगिकी में विकास",
    topics: ["shaikshik-praudyogiki"],
  },
];

// Card copy below is { en, hi }; pages resolve it for the reader's site
// language with loc() from lib/site-lang.js.

const TET_FACTS = {
  en: ["150 questions", "150 marks", "2½ hours", "No negative marking"],
  hi: ["150 प्रश्न", "150 अंक", "2½ घंटे", "कोई ऋणात्मक अंकन नहीं"],
};

const CTET_SECTIONS = [
  {
    id: "paper1",
    name: "Paper 1",
    nameHi: "पेपर 1",
    eyebrow: { en: "Classes 1–5 · Primary level", hi: "कक्षा 1–5 · प्राथमिक स्तर" },
    blurb: {
      en: "For candidates who want to teach at the primary level. Child Development & Pedagogy, the two languages, Mathematics and Environmental Studies.",
      hi: "प्राथमिक स्तर पर पढ़ाने के इच्छुक अभ्यर्थियों के लिए। बाल विकास एवं शिक्षाशास्त्र, दोनों भाषाएँ, गणित और पर्यावरण अध्ययन।",
    },
    facts: TET_FACTS,
    kind: "subject",
    scope: { examId: "ctet", paper: "paper1", stream: null },
  },
  {
    id: "paper2-science",
    name: "Paper 2 — Mathematics & Science",
    nameHi: "पेपर 2 — गणित एवं विज्ञान",
    eyebrow: { en: "Classes 6–8 · Upper primary", hi: "कक्षा 6–8 · उच्च प्राथमिक स्तर" },
    blurb: {
      en: "For the upper primary Maths & Science stream. Child Development & Pedagogy, the two languages, plus Mathematics and Science.",
      hi: "उच्च प्राथमिक गणित एवं विज्ञान वर्ग के लिए। बाल विकास एवं शिक्षाशास्त्र, दोनों भाषाएँ, साथ में गणित और विज्ञान।",
    },
    facts: TET_FACTS,
    kind: "subject",
    scope: { examId: "ctet", paper: "paper2", stream: "science" },
  },
  {
    id: "paper2-sst",
    name: "Paper 2 — Social Studies",
    nameHi: "पेपर 2 — सामाजिक अध्ययन",
    eyebrow: { en: "Classes 6–8 · Upper primary", hi: "कक्षा 6–8 · उच्च प्राथमिक स्तर" },
    blurb: {
      en: "For the upper primary Social Studies stream. Child Development & Pedagogy, the two languages, plus History, Geography and Civics.",
      hi: "उच्च प्राथमिक सामाजिक अध्ययन वर्ग के लिए। बाल विकास एवं शिक्षाशास्त्र, दोनों भाषाएँ, साथ में इतिहास, भूगोल और नागरिक शास्त्र।",
    },
    facts: TET_FACTS,
    kind: "subject",
    scope: { examId: "ctet", paper: "paper2", stream: "sst" },
  },
];

const TGT_FACTS = {
  en: ["Syllabus-wise", "30 per paper", "PYQ based", "Explanations included"],
  hi: ["पाठ्यक्रम के अनुसार", "हर पेपर में 30 प्रश्न", "विगत वर्षों के प्रश्न", "व्याख्या सहित"],
};

/**
 * Full-length papers on the Commission's new pattern: 120 questions — 90 from
 * the candidate's subject and 30 of General Studies — at 3 marks each (360),
 * with a third of a question's marks (1) taken off for every wrong answer.
 * Built from the subject banks below by buildFullMocks().
 */
const FULL_MOCK = {
  count: 5,
  subjectSize: 90,
  gsSize: 30,
  // A wrong answer costs one-third of a mark: 3 wrong answers = 1 mark off.
  marking: { correct: 3, wrong: 1 / 3, wrongLabel: "1/3" },
};
const FULL_MOCK_SIZE = FULL_MOCK.subjectSize + FULL_MOCK.gsSize;

const FULL_MOCK_PAPERS = [
  { id: "hindi", name: "Hindi — Full Mock", nameHi: "हिन्दी — फुल मॉक टेस्ट", subject: "hindi" },
  { id: "english", name: "English — Full Mock", nameHi: "अंग्रेज़ी — फुल मॉक टेस्ट", subject: "english" },
  { id: "sanskrit", name: "Sanskrit — Full Mock", nameHi: "संस्कृत — फुल मॉक टेस्ट", subject: "sanskrit" },
  { id: "economics", name: "Economics — Full Mock", nameHi: "अर्थशास्त्र — फुल मॉक टेस्ट", subject: "economics" },
];

const UP_TGT_PGT_SECTIONS = [
  {
    id: "full-mock",
    name: "Full Mock Tests",
    nameHi: "फुल मॉक टेस्ट",
    eyebrow: { en: "New exam pattern · TGT & PGT", hi: "नया परीक्षा पैटर्न · TGT और PGT" },
    blurb: {
      en: "Complete papers on the new pattern — 90 questions from your subject and 30 of General Studies, drawn from every unit of the syllabus, 3 marks each with 1/3 negative marking.",
      hi: "नए पैटर्न पर पूरे पेपर — 90 प्रश्न आपके विषय से और 30 सामान्य अध्ययन से, पाठ्यक्रम की हर इकाई से लिए गए, हर प्रश्न 3 अंक का, 1/3 ऋणात्मक अंकन के साथ।",
    },
    facts: {
      en: ["120 questions", "360 marks", "2 hours", "1/3 negative marking"],
      hi: ["120 प्रश्न", "360 अंक", "2 घंटे", "1/3 ऋणात्मक अंकन"],
    },
    kind: "topic",
    source: "uptgt-full",
    // Same questions as the subject banks, so the bank's totals skip it.
    derived: true,
    itemWord: "wSubjects",
    mockSize: FULL_MOCK_SIZE,
    marking: FULL_MOCK.marking,
    sub: {
      en: "Pick your subject. Each paper has 120 questions: 90 from the subject and 30 of General Studies, mixed across every syllabus unit, and no question repeats between the five papers. Every question carries 3 marks; each wrong answer takes off 1/3 of a mark (3 wrong answers = 1 mark). Total 360 marks, 2 hours.",
      hi: "अपना विषय चुनें। हर पेपर में 120 प्रश्न हैं: 90 विषय से और 30 सामान्य अध्ययन से, पाठ्यक्रम की हर इकाई से मिलाकर, और पाँचों पेपरों में कोई प्रश्न दोहराया नहीं गया है। हर प्रश्न 3 अंक का है; हर गलत उत्तर पर 1/3 अंक कटेगा (3 गलत उत्तर = 1 अंक)। कुल 360 अंक, 2 घंटे।",
    },
    topics: FULL_MOCK_PAPERS,
  },
  {
    id: "hindi",
    name: "Hindi",
    nameHi: "हिन्दी",
    eyebrow: { en: "Subject", hi: "विषय" },
    blurb: {
      en: "The Hindi paper in the order the syllabus runs — history of literature, history of prose, poetics, linguistics, grammar and Sanskrit, with every unit split into its chapters.",
      hi: "हिन्दी का पेपर ठीक उसी क्रम में जिस क्रम में पाठ्यक्रम चलता है — साहित्य का इतिहास, गद्य साहित्य का इतिहास, काव्यशास्त्र, भाषा विज्ञान, व्याकरण और संस्कृत, हर इकाई अपने अध्यायों में बँटी हुई।",
    },
    facts: TGT_FACTS,
    kind: "topic",
    scope: { examId: "hindi-sahitya" },
    topics: HINDI_TOPICS,
    groups: HINDI_UNITS,
  },
  {
    id: "english",
    name: "English",
    nameHi: "अंग्रेज़ी",
    eyebrow: { en: "Subject", hi: "विषय" },
    blurb: {
      en: "The English paper laid out the way the syllabus index prints it — language and grammar, forms of literature, figures of speech and the prescribed authors — with every unit split into its own chapters.",
      hi: "अंग्रेज़ी का पेपर उसी क्रम में जैसा पाठ्यक्रम की सूची में छपा है — भाषा और व्याकरण, साहित्य की विधाएँ, अलंकार और निर्धारित लेखक — हर इकाई अपने अध्यायों में बँटी हुई।",
    },
    facts: TGT_FACTS,
    kind: "topic",
    scope: { examId: "english-literature" },
    topics: ENGLISH_TOPICS,
    groups: ENGLISH_UNITS,
  },
  {
    id: "sanskrit",
    name: "Sanskrit",
    nameHi: "संस्कृत",
    eyebrow: { en: "Subject", hi: "विषय" },
    blurb: {
      en: "The Sanskrit paper in syllabus order — grammar and the Mahabhashya, literature and metre, darshan and dharmashastra, linguistics, scripts and translation, and teaching methods — with every unit split into its chapters.",
      hi: "संस्कृत का पेपर पाठ्यक्रम के क्रम में — व्याकरण और महाभाष्य, साहित्य और छन्द, दर्शन और धर्मशास्त्र, भाषा विज्ञान, लिपि और अनुवाद, तथा शिक्षण विधियाँ — हर इकाई अपने अध्यायों में बँटी हुई।",
    },
    facts: TGT_FACTS,
    kind: "topic",
    // The two older Sanskrit workbooks were loaded with the Hindi bank.
    scope: { examId: "sanskrit", alsoFiles: SANSKRIT_BORROWED },
    topics: SANSKRIT_TOPICS,
    groups: SANSKRIT_UNITS,
  },
  {
    id: "economics",
    name: "Economics",
    nameHi: "अर्थशास्त्र",
    eyebrow: { en: "Subject", hi: "विषय" },
    blurb: {
      en: "The Economics paper in index order — TGT level first (money, international trade, the Indian economy, industrialisation), then PGT level (public finance, monetary and international economics, development, statistics) — with every unit split into its topics.",
      hi: "अर्थशास्त्र का पेपर इंडेक्स के क्रम में — पहले TGT स्तर (मुद्रा, अन्तर्राष्ट्रीय व्यापार, भारतीय अर्थव्यवस्था, औद्योगीकरण), फिर PGT स्तर (लोक वित्त, मौद्रिक एवं अन्तर्राष्ट्रीय अर्थशास्त्र, आर्थिक विकास, सांख्यिकी) — हर इकाई अपने अध्यायों में बँटी हुई।",
    },
    facts: TGT_FACTS,
    kind: "topic",
    scope: { examId: "economics" },
    topics: ECONOMICS_TOPICS,
    groups: ECONOMICS_UNITS,
    // The page prints these as headings over their units, numbering the units
    // afresh under each, the way the index does.
    divisions: ECONOMICS_DIVISIONS,
    fullMockLayout: ECONOMICS_FULL_MOCK_LAYOUT,
  },
  {
    id: "general-studies",
    name: "General Studies",
    nameHi: "सामान्य अध्ययन",
    eyebrow: { en: "Subject", hi: "विषय" },
    blurb: {
      en: "All ten units of the Commission's syllabus in order — current affairs, history, constitution, economy, geography, science & technology, environment, computers, ICT and educational technology, with every unit split into its chapters.",
      hi: "आयोग के पाठ्यक्रम की दसों इकाइयाँ उसी क्रम में — समसामयिकी, इतिहास, संविधान, अर्थव्यवस्था, भूगोल, विज्ञान एवं प्रौद्योगिकी, पर्यावरण, कम्प्यूटर, ICT और शैक्षिक प्रौद्योगिकी, हर इकाई अपने अध्यायों में बँटी हुई।",
    },
    facts: TGT_FACTS,
    kind: "topic",
    scope: { examId: "general-studies" },
    topics: GS_TOPICS,
    groups: GS_UNITS,
  },
];

const MP_POLICE_FACTS = {
  en: ["100 questions", "100 marks", "2 hours", "No negative marking"],
  hi: ["100 प्रश्न", "100 अंक", "2 घंटे", "कोई ऋणात्मक अंकन नहीं"],
};

// These sections read `mp_police_questions` through lib/mp-police.js rather
// than `ctet_questions`; `source` is what routes them there.
const MP_POLICE_SECTIONS = [
  {
    id: "previous-papers",
    name: "Previous Year Papers",
    nameHi: "विगत वर्षों के पेपर",
    eyebrow: { en: "Full papers · 2023 & 2025", hi: "पूरे पेपर · 2023 और 2025" },
    blurb: {
      en: "The actual constable papers, sitting by sitting — every shift as it was set, with figures and diagrams, answers and worked explanations.",
      hi: "आरक्षक भर्ती के असली पेपर, पाली दर पाली — हर पाली ठीक वैसी जैसी आई थी, आकृतियों और चित्रों, उत्तरों और हल सहित।",
    },
    facts: MP_POLICE_FACTS,
    kind: "topic",
    source: "mp-police",
    // A sitting is attempted whole, as one paper.
    mockSize: 100,
    itemWord: "wPapers",
    groupLabel: { en: "Papers", hi: "पेपर" },
    paperTitle: { en: "Full paper", hi: "पूरा पेपर" },
    sub: {
      en: "Every shift of the written exam, newest first. Pick a paper to attempt it in full.",
      hi: "लिखित परीक्षा की हर पाली, सबसे नई पहले। पूरा पेपर हल करने के लिए कोई पेपर चुनें।",
    },
  },
  {
    id: "subject-practice",
    name: "Subject-wise Practice",
    nameHi: "विषयवार अभ्यास",
    eyebrow: { en: "Same questions · by subject", hi: "वही प्रश्न · विषयवार" },
    blurb: {
      en: "The same previous-year questions regrouped by subject — General Knowledge, Science, Reasoning and Mathematics — in mock papers of 30.",
      hi: "विगत वर्षों के वही प्रश्न विषय के अनुसार — सामान्य ज्ञान, विज्ञान, तर्कशक्ति और गणित — 30 प्रश्नों के मॉक पेपरों में।",
    },
    facts: {
      en: ["Subject-wise", "30 per paper", "PYQ based", "Explanations included"],
      hi: ["विषयवार", "हर पेपर में 30 प्रश्न", "विगत वर्षों के प्रश्न", "व्याख्या सहित"],
    },
    kind: "subject",
    source: "mp-police",
  },
];

/**
 * Everything a bank's four pages need: where it lives in the URL, how it is
 * introduced, the command that loads it, and its sections. `resultPrefix`
 * keeps saved results separable in the admin dashboard, which keys on ids.
 */
export const BANKS = [
  {
    id: "ctet",
    base: "/ctet",
    name: "CTET",
    resultPrefix: "ctet",
    setupCommand: "npm run setup:ctet",
    chooseTitle: "CTET · Choose a section",
    sectionStripTitle: { en: "Choose a section", hi: "अनुभाग चुनें" },
    chooseSub: {
      en: "Every section is split into mock papers of 30 questions, scored as soon as you submit. Paper 1 and Paper 2 are organised by subject, exactly as the real paper runs them.",
      hi: "हर अनुभाग 30 प्रश्नों के मॉक पेपरों में बँटा है, जो जमा करते ही जाँचे जाते हैं। पेपर 1 और पेपर 2 विषयवार हैं, ठीक वैसे ही जैसे असली पेपर चलता है।",
    },
    sections: CTET_SECTIONS,
  },
  {
    id: "up-tgt-pgt",
    base: "/up-tgt-pgt",
    name: "UP TGT / PGT",
    resultPrefix: "uptgt",
    setupCommand: "npm run setup:ctet",
    chooseTitle: "UP TGT / PGT · Choose a subject",
    sectionStripTitle: { en: "Choose a subject", hi: "विषय चुनें" },
    chooseSub: {
      en: "Practice for the UP TGT and PGT exams on the new UPESSC pattern: 120 questions in 2 hours — 90 from your subject and 30 General Studies — at +3 for a correct answer and −1 for a wrong one. Take full mocks built to that pattern, or practise topic by topic in papers of 30 questions.",
      hi: "UPESSC के नए पैटर्न पर UP TGT और PGT परीक्षाओं का अभ्यास: 2 घंटे में 120 प्रश्न — 90 आपके विषय से और 30 सामान्य अध्ययन से — सही उत्तर पर +3 और गलत पर −1। इसी पैटर्न पर बने फुल मॉक दें, या अध्यायवार 30 प्रश्नों के पेपरों में अभ्यास करें।",
    },
    sections: UP_TGT_PGT_SECTIONS,
  },
  {
    id: "mp-police",
    base: "/mp-police",
    name: "MP Police",
    resultPrefix: "mppolice",
    setupCommand: "npm run setup:mp-police",
    chooseTitle: "MP Police · Choose how to practise",
    sectionStripTitle: { en: "Choose how to practise", hi: "अभ्यास का तरीका चुनें" },
    chooseSub: {
      en: "Previous-year papers of the MP Police Constable written exam. Attempt a sitting in full exactly as it was set, or practise the same questions subject by subject.",
      hi: "मध्य प्रदेश पुलिस आरक्षक लिखित परीक्षा के विगत वर्षों के पेपर। कोई पाली ठीक वैसी ही पूरी हल करें जैसी आई थी, या वही प्रश्न विषयवार अभ्यास करें।",
    },
    sections: MP_POLICE_SECTIONS,
  },
];

export function findBank(bankId) {
  return BANKS.find((b) => b.id === bankId) || null;
}

export function findSection(bank, sectionId) {
  return bank.sections.find((s) => s.id === sectionId) || null;
}

/** WHERE fragment + params that narrow `ctet_questions` down to one section. */
function scopeSql(section, startIndex = 1) {
  const { examId, paper, stream, alsoFiles } = section.scope;
  const params = [examId];
  let sql = `exam_id = $${startIndex}`;
  if (alsoFiles?.length) {
    params.push(alsoFiles);
    sql = `(${sql} OR source_file = ANY($${startIndex + params.length - 1}))`;
  }
  if (paper !== undefined) {
    params.push(paper);
    sql += ` AND paper IS NOT DISTINCT FROM $${startIndex + params.length - 1}`;
  }
  if (stream !== undefined) {
    params.push(stream);
    sql += ` AND stream IS NOT DISTINCT FROM $${startIndex + params.length - 1}`;
  }
  return { sql, params };
}

/** Questions per paper in a section: MOCK_SIZE unless the section sets its own. */
export function mockSizeOf(section) {
  return section?.mockSize || MOCK_SIZE;
}

function withMocks(topic, size = MOCK_SIZE) {
  return { ...topic, mocks: Math.max(1, Math.ceil(topic.total / size)) };
}

async function listMpPoliceTopics(section) {
  const topics = await listMpTopics(section);
  return topics.map((t) => withMocks(t, mockSizeOf(section)));
}

/** True for a topic that takes only part of the workbooks it names. */
function isSplit(topic) {
  return Boolean(topic.parts?.length || topic.subjects?.length);
}

/**
 * WHERE fragment selecting one topic's rows, appending its values to `params`.
 *
 * A topic is normally one or more whole workbooks. Where a booklet covers more
 * than one syllabus unit — the GS science booklet runs Physics, Chemistry,
 * Biology and Technology; the ICT one runs computer terminology and ICT
 * applications — the topic also names the chapter headings (`part`) or the
 * finer section headings (`subject_name`) that belong to it, so one file can
 * serve several topics without the Excel ever being re-parsed.
 */
function topicFilter(topic, params) {
  params.push(topic.files);
  let sql = `source_file = ANY($${params.length})`;

  const within = [];
  if (topic.parts?.length) {
    params.push(topic.parts);
    within.push(`part = ANY($${params.length})`);
  }
  if (topic.subjects?.length) {
    params.push(topic.subjects);
    within.push(`subject_name = ANY($${params.length})`);
  }
  if (within.length) sql += ` AND (${within.join(" OR ")})`;

  return sql;
}

/** Turn a stray workbook name into something readable, e.g. "Hindi Kavya". */
function labelFromFile(file) {
  return file
    .replace(/\.xlsx?$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b(PYQ|MCQ|extraction|extracted|draft|questions?)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function slugFromFile(file) {
  return (
    labelFromFile(file)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "topic"
  );
}

async function listSubjectTopics(section) {
  const scope = scopeSql(section);
  const { rows } = await query(
    `SELECT subject_id AS id,
            MIN(subject_name) AS name,
            COUNT(DISTINCT ${DEDUP})::int AS total
       FROM ctet_questions
      WHERE ${scope.sql} AND ${USABLE}
      GROUP BY subject_id`,
    scope.params
  );

  const rank = (id) => {
    const i = SUBJECT_ORDER.indexOf(id);
    return i === -1 ? SUBJECT_ORDER.length : i;
  };
  return rows
    .filter((r) => r.total > 0)
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
    .map((t) => ({ ...withMocks(t), nameHi: subjectNameHi(t.id) }));
}

async function listFileTopics(section) {
  const scope = scopeSql(section);
  const [{ rows }, { rows: partRows }] = await Promise.all([
    query(
      `SELECT source_file AS file, COUNT(DISTINCT ${DEDUP})::int AS total
         FROM ctet_questions
        WHERE ${scope.sql} AND ${USABLE}
        GROUP BY source_file`,
      scope.params
    ),
    // Per heading too, so a topic that is one heading of one workbook (most
    // of Economics' index topics) is counted without a query of its own.
    query(
      `SELECT source_file AS file, part, COUNT(DISTINCT ${DEDUP})::int AS total
         FROM ctet_questions
        WHERE ${scope.sql} AND ${USABLE} AND part IS NOT NULL
        GROUP BY source_file, part`,
      scope.params
    ),
  ]);

  // Files with no usable rows (e.g. the bad-OCR draft) never reach this map.
  const counts = new Map(rows.map((r) => [r.file, r.total]));
  const partKey = (file, part) => `${file}\u0000${part}`;
  const partCounts = new Map(partRows.map((r) => [partKey(r.file, r.part), r.total]));
  const claimed = new Set();
  const topics = [];

  for (const t of section.topics || []) {
    const files = t.files.filter((f) => counts.has(f));
    files.forEach((f) => claimed.add(f));
    if (!files.length) continue;
    topics.push({ ...t, files });
  }

  // Anything the map does not mention still gets a card of its own.
  for (const r of rows) {
    if (claimed.has(r.file)) continue;
    topics.push({
      id: slugFromFile(r.file),
      name: labelFromFile(r.file),
      nameHi: null,
      files: [r.file],
    });
  }

  // One whole workbook, or one heading of one, is already counted above.
  // Anything else — a topic spanning two workbooks, which may repeat
  // questions, or one taking several headings — has to be counted in one go.
  const totals = await Promise.all(
    topics.map(async (t) => {
      if (t.files.length === 1 && !isSplit(t)) return counts.get(t.files[0]) || 0;
      if (t.files.length === 1 && t.parts?.length === 1 && !t.subjects?.length) {
        return partCounts.get(partKey(t.files[0], t.parts[0])) || 0;
      }
      const params = [...scope.params];
      const { rows: n } = await query(
        `SELECT COUNT(DISTINCT ${DEDUP})::int AS total
           FROM ctet_questions
          WHERE ${scope.sql} AND ${USABLE} AND ${topicFilter(t, params)}`,
        params
      );
      return n[0].total;
    })
  );

  return topics
    .map((t, i) => ({ ...t, total: totals[i] }))
    .filter((t) => t.total > 0)
    .map((t) => withMocks(t));
}

/** Subjects (a paper's syllabus) or literature topics, depending on section. */
export async function getTopics(section) {
  if (section.source === "mp-police") return listMpPoliceTopics(section);
  if (section.source === "uptgt-full") return listFullMockPapers();
  return section.kind === "topic"
    ? listFileTopics(section)
    : listSubjectTopics(section);
}

export async function findTopic(section, topicId) {
  const topics = await getTopics(section);
  return topics.find((t) => t.id === topicId) || null;
}

/**
 * Topics arranged under their syllabus units. Returns null for a section that
 * has no units, so callers fall back to a plain list.
 */
export async function getGroupedTopics(section) {
  // Previous-year papers are grouped by the year they were set.
  if (section.source === "mp-police") {
    return section.kind === "topic" ? groupMpTopics(await getTopics(section)) : null;
  }
  if (!section.groups) return null;
  const topics = await getTopics(section);
  const byId = new Map(topics.map((t) => [t.id, t]));
  const claimed = new Set();

  const groups = section.groups
    .map((g) => {
      // Unit order wins over the order the topics came back in.
      const list = g.topics.map((id) => byId.get(id)).filter(Boolean);
      list.forEach((t) => claimed.add(t.id));
      return { ...g, topics: list };
    })
    .filter((g) => g.topics.length);

  const rest = topics.filter((t) => !claimed.has(t.id));
  if (rest.length) {
    groups.push({
      id: "other",
      name: "Other topics",
      nameHi: "अन्य अध्याय",
      topics: rest,
    });
  }
  return groups;
}

/** Question counts per section, for a bank's landing page. */
export async function getBankOverview(bank) {
  return Promise.all(
    bank.sections.map(async (section) => {
      const topics = await getTopics(section);
      const groups = await getGroupedTopics(section);
      return {
        ...section,
        topicCount: topics.length,
        groupCount: groups ? groups.length : 0,
        total: topics.reduce((a, t) => a + t.total, 0),
        mocks: topics.reduce((a, t) => a + t.mocks, 0),
      };
    })
  );
}

/**
 * One mock paper: MOCK_SIZE questions, sliced deterministically so a given
 * mock number always contains the same questions.
 */
export async function getMockQuestions(section, topic, mockNum, lang) {
  if (section.source === "mp-police") {
    return getMpMockQuestions(section, topic, mockNum, mockSizeOf(section), lang);
  }
  if (section.source === "uptgt-full") return getFullMockPaper(topic, mockNum, lang);
  const scope = scopeSql(section);
  const params = [...scope.params];

  let topicSql;
  if (section.kind === "topic") {
    topicSql = topicFilter(topic, params);
  } else {
    params.push(topic.id);
    topicSql = `subject_id = $${params.length}`;
  }

  params.push(MOCK_SIZE, (mockNum - 1) * MOCK_SIZE);

  const { rows } = await query(
    `SELECT ${QUESTION_COLS}
       FROM (
         SELECT DISTINCT ON (${DEDUP}) id, ${QUESTION_COLS}
           FROM ctet_questions
          WHERE ${scope.sql} AND ${topicSql} AND ${USABLE}
          ORDER BY ${DEDUP}, id
       ) q
      ORDER BY id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return rows.map((r) => ({
    question: r.question,
    options: { A: r.option_a, B: r.option_b, C: r.option_c, D: r.option_d },
    correct: r.correct,
    explanation: r.explanation,
  }));
}

/**
 * Label used on titles and breadcrumbs, for a site language: the Devanagari
 * name in "hi", the English one in "en", both (Hindi first) in "both".
 */
export function displayLabel(item, lang) {
  if (lang === "hi") return item.nameHi || item.name;
  if (lang === "en") return item.name;
  return item.nameHi && item.nameHi !== item.name
    ? `${item.nameHi} / ${item.name}`
    : item.name;
}

// ---------------------------------------------------------------------------
// UP TGT/PGT full mock papers
//
// Each paper is assembled from the subject banks: the subject's 90 questions
// are shared out across all of its syllabus units (bigger units get more, but
// every unit gets some), and within a unit across all of its topics in turn;
// General Studies' 30 are shared across its ten units the same way, and are
// the same for every subject (see buildGsSections). The five papers are drawn
// one after another from the same shuffled pools, so no question appears in
// two of them, and every shuffle is seeded so a paper is the same on every
// visit (resume and saved results depend on that).
// ---------------------------------------------------------------------------

/** Small seeded PRNG (FNV-1a hash into mulberry32). */
function seededRandom(seedText) {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, seedText) {
  const rnd = seededRandom(seedText);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Several GS workbooks were extracted from PDFs whose Hindi font did not map
 * to Unicode, so words come out mangled ("निम्नलिखित" as "कनम्नकलखखत",
 * "किस" as "ककस"). Each pattern below matches a word shape that real Hindi
 * never produces — a vowel sign opening a word, two vowel signs stacked, the
 * usual corruptions of निम्नलिखित — and the score is the share of Devanagari
 * words that match. On the clean Hindi bank it is 0 for every question.
 */
const GARBLED_WORD = [
  /^[\u093E-\u094C\u0902\u0903\u0901\u094D]/u,
  /(सनम्न|वनम्न|कनम्न|निम्ननि|नलनखत|सलत्वखत|विखि|कलखख|लिनख)/u,
  /^(ककस|वकस|क्ा|कतन|ह़ि|िंस्कृ|असभ|संबंतध)/u,
  /([\u093F-\u094C])\1/u,
  /[\u093F-\u094C]{2,}/u,
  /\u093F[\u093E-\u094C]/u,
  /\u0902[\u093E-\u094C]/u,
];

export function garbleScore(row) {
  const text = [row.question, row.option_a, row.option_b, row.option_c, row.option_d].join(" ");
  const words = text.split(/\s+/).filter((w) => /[ऀ-ॿ]/.test(w));
  if (!words.length) return 0;
  return words.filter((w) => GARBLED_WORD.some((r) => r.test(w))).length / words.length;
}

/** Up to this share of mangled words a question still reads; above it, it is left out. */
const MAX_GARBLE = 0.2;
const READABLE = 0.1;

/**
 * GS workbooks whose Hindi did not survive extraction. garbleScore() only sees
 * some of the damage — "कितना" printed as "वकतना", "प्रतिशत" as "प्रवतशत",
 * "स्थित" as "खथथत" all look like words — and checked against the vocabulary
 * of the clean banks nearly every row of these files has broken words. Full
 * mocks leave them out entirely until they are extracted again.
 */
const GARBLED_GS_FILES = new Set([
  "Ancient_History_Questions.xlsx",
  "Adhunik_Bharat_Question_Bank.xlsx",
  "Bhartiya_Samvidhan_Questions.xlsx",
  "Indian_Economy_Questions.xlsx",
  "Krishi_Vanijya_Vyapar_Questions.xlsx",
  "Bharat_ka_Bhugol_Questions.xlsx",
  "Samanya_Vighyan_Questions.xlsx",
]);

/**
 * Questions taken out of the full mocks after review, by workbook and Excel
 * row. Each is swapped, in its own slot, for the next unused question of the
 * same topic (see replaceSkipped), so no other question in any paper moves.
 */
const FULL_MOCK_SKIP = new Map(
  Object.entries({
    // Hindi. Mock 1 Q31 lost its List-II and the key cannot be confirmed;
    // in mock 4 Q39 all four works listed are autobiographies.
    "Vividh_Chapter12.xlsx": [28],
    "Atmakatha_PYQ.xlsx": [49],
    // General Studies: two right answers, an answer key that contradicts
    // itself, or dated figures that cannot be checked.
    "UP_Samanya_Gyan_Questions (1).xlsx": [62, 69, 71, 80, 88, 114, 118, 156, 173, 187, 198],
    "ICT_Questions_Extracted.xlsx": [66, 67, 72, 83, 117],
    "Educational_Technology_Questions.xlsx": [5, 11, 15, 19, 21, 23, 48],
  }).map(([file, rows]) => [file, new Set(rows)])
);

function isSkipped(row) {
  return FULL_MOCK_SKIP.get(row.source_file)?.has(row.source_row) ?? false;
}

/** Four options, each with real text (not a stray "-"), and no two alike. */
function hasFourDistinctOptions(row) {
  const opts = [row.option_a, row.option_b, row.option_c, row.option_d].map((o) => (o || "").trim());
  return opts.every((o) => /[\p{L}\p{N}]/u.test(o)) && new Set(opts).size === 4;
}

/**
 * The economics booklets print graphs (indifference curves, cost curves), and
 * the extraction kept each one only as a bracketed description in words:
 * "[चित्र: X-अक्ष पर आलू, Y-अक्ष पर टॉमेटो; …]". Good enough to study from,
 * too thin to answer against the clock, so full papers leave them out.
 */
const DESCRIBED_FIGURE = /\[\s*(चित्र|आरेख|ग्राफ|तालिका|figure|diagram|graph|table)/iu;

/**
 * Whether a row may go into a full paper. General Studies is held to more than
 * the subject banks, because most of it came through bad extractions: its
 * workbook must be readable, a topic that lists hand-checked rows
 * (`fullMockRows`) gives only those, and the question needs four real options.
 * Economics, added after the other papers were reviewed, needs four real
 * options and no diagram described in words. Hindi, English and Sanskrit keep
 * the plain rules, so their papers do not move.
 */
function fitsFullMock(section, topic, row) {
  if (section.id === "economics") {
    return hasFourDistinctOptions(row) && !DESCRIBED_FIGURE.test(row.question);
  }
  if (section.id !== "general-studies") return true;
  if (GARBLED_GS_FILES.has(row.source_file)) return false;
  if (topic.fullMockRows && !topic.fullMockRows.includes(row.source_row)) return false;
  return hasFourDistinctOptions(row);
}

/** A question a full paper can carry: two options at least, and the answer among them. */
function isComplete(row) {
  const key = { A: row.option_a, B: row.option_b, C: row.option_c, D: row.option_d };
  return Boolean(row.question && row.option_a && row.option_b && key[row.correct]);
}

function rowMatchesTopic(row, topic) {
  if (!topic.files.includes(row.source_file)) return false;
  if (!isSplit(topic)) return true;
  return Boolean(
    (topic.parts?.length && topic.parts.includes(row.part)) ||
      (topic.subjects?.length && topic.subjects.includes(row.subject_name))
  );
}

/**
 * One subject's questions, arranged unit → topic → shuffled pool. Topics marked
 * `noFullMock` (questions that lean on a passage that was not stored) are left out.
 */
async function fullMockPools(section) {
  const scope = scopeSql(section);
  const { rows } = await query(
    `SELECT DISTINCT ON (${DEDUP}) ${DEDUP} AS k, id, source_file, source_row, part, subject_name, ${QUESTION_COLS}
       FROM ctet_questions
      WHERE ${scope.sql} AND ${USABLE}
      ORDER BY ${DEDUP}, id`,
    scope.params
  );

  // A subject whose page was re-arranged after its papers were reviewed keeps
  // drawing them from the layout they were built on.
  const layout = section.fullMockLayout ? { ...section, ...section.fullMockLayout } : section;
  const groups = (await getGroupedTopics(layout)) || [];
  const units = groups
    .map((g) => ({
      id: g.id,
      topics: g.topics.filter((t) => !t.noFullMock).map((t) => ({ ...t, pool: [] })),
    }))
    .filter((u) => u.topics.length);

  // Each question goes to the first topic that claims it, in syllabus order.
  const all = units.flatMap((u) => u.topics);
  for (const r of rows) {
    if (!isComplete(r)) continue;
    r.garble = garbleScore(r);
    if (r.garble > MAX_GARBLE) continue;
    const topic = all.find((t) => rowMatchesTopic(r, t));
    if (topic && fitsFullMock(section, topic, r)) topic.pool.push(r);
  }

  for (const u of units) {
    u.topics = u.topics.filter((t) => t.pool.length);
    for (const t of u.topics) {
      // Shuffled, but the cleanest-reading questions are used up first.
      const seed = `uptgt-full:${section.id}:${t.id}`;
      const byId = (a, b) => a.id - b.id;
      const clean = t.pool.filter((r) => r.garble <= READABLE).sort(byId);
      const rest = t.pool.filter((r) => r.garble > READABLE).sort(byId);
      t.pool = [...shuffled(clean, seed), ...shuffled(rest, seed + ":2")];
      t.cursor = 0;
    }
    u.size = u.topics.reduce((a, t) => a + t.pool.length, 0);
    u.next = 0; // which topic of the unit gives the next question
  }
  return units.filter((u) => u.size);
}

/**
 * How many of `n` questions each unit gives: in proportion to the square root
 * of its size, so big units weigh more without drowning the small ones, and
 * every unit gets at least one while there are enough slots to go round.
 */
function unitQuotas(units, n) {
  const w = units.map((u) => Math.sqrt(u.size));
  const sum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => (x / sum) * n);
  const floor = n >= units.length ? 1 : 0;
  const q = raw.map((x) => Math.max(floor, Math.floor(x)));
  let left = n - q.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, rem: x - Math.floor(x) }))
    .sort((a, b) => b.rem - a.rem);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) q[order[k].i]++;
  // The minimum of one can overshoot: take back from the largest quotas.
  while (left < 0) {
    const i = q.indexOf(Math.max(...q));
    q[i]--;
    left++;
  }
  return q;
}

/** The next question from a unit, rotating through its topics. */
function takeFromUnit(unit) {
  for (let tries = 0; tries < unit.topics.length; tries++) {
    const t = unit.topics[unit.next % unit.topics.length];
    unit.next++;
    if (t.cursor < t.pool.length) return t.pool[t.cursor++];
  }
  return null;
}

/** Draws `n` questions for one paper, spilling over to other units if one runs dry. */
function drawPaper(units, n) {
  if (!units.length) return [];
  const quotas = unitQuotas(units, n);
  const picked = [];
  units.forEach((u, i) => {
    for (let k = 0; k < quotas[i]; k++) {
      const r = takeFromUnit(u);
      if (r) picked.push(r);
    }
  });
  // A unit that ran out leaves slots; fill them from whatever is left.
  for (let i = 0; picked.length < n && i < n * units.length; i++) {
    const r = takeFromUnit(units[i % units.length]);
    if (r) picked.push(r);
  }
  // Every pool used up (only in a tiny bank): reuse questions rather than fall short.
  if (picked.length < n) {
    units.forEach((u) => u.topics.forEach((t) => (t.cursor = 0)));
    const seen = new Set(picked.map((r) => r.k));
    for (let i = 0; picked.length < n && i < n * units.length * 2; i++) {
      const r = takeFromUnit(units[i % units.length]);
      if (r && !seen.has(r.k)) {
        seen.add(r.k);
        picked.push(r);
      }
    }
  }
  return picked;
}

/**
 * The next question no paper has used, for a slot whose question was skipped:
 * from the same topic if it has any left, then the same unit, then anywhere.
 * A stand-in must have four real options, whatever its bank — it is chosen
 * from questions no paper uses, so holding it to more moves nothing else.
 */
function takeReplacement(units, row) {
  const unit = units.find((u) => u.topics.some((t) => t.pool.includes(row)));
  const own = unit?.topics.find((t) => t.pool.includes(row));
  const order = [own, ...(unit?.topics || []), ...units.flatMap((u) => u.topics)];
  for (const t of order) {
    while (t && t.cursor < t.pool.length) {
      const r = t.pool[t.cursor++];
      if (!isSkipped(r) && hasFourDistinctOptions(r)) return r;
    }
  }
  return null;
}

/**
 * Swaps every skipped question in the drawn papers for a fresh one, in the
 * same place in the list. Runs after all the papers are drawn, so the
 * replacements come from what none of them used, and before the papers are
 * shuffled, so a replacement lands exactly where the question it replaces was.
 */
function replaceSkipped(units, drawn) {
  for (const picked of drawn) {
    picked.forEach((r, i) => {
      if (isSkipped(r)) picked[i] = takeReplacement(units, r) || r;
    });
  }
}

const FULL_TTL_MS = 10 * 60 * 1000;
const fullCache = new Map(); // build key -> { at, promise }

/** Runs `build` once per key and keeps its result for FULL_TTL_MS. */
function cachedBuild(key, build) {
  const hit = fullCache.get(key);
  if (hit && Date.now() - hit.at < FULL_TTL_MS) return hit.promise;
  const promise = build();
  fullCache.set(key, { at: Date.now(), promise });
  promise.catch(() => fullCache.delete(key));
  return promise;
}

/**
 * The General Studies half, one per paper number. It does not depend on the
 * subject: paper m of Hindi, English, Sanskrit and Economics carries the same 30 GS
 * questions in the same order. That order is the one the Hindi papers have
 * always had (hence the "hindi" seed), so the Hindi papers did not change when
 * the other subjects were brought into line with them.
 */
function buildGsSections() {
  return cachedBuild("gs:shared", async () => {
    const gs = UP_TGT_PGT_SECTIONS.find((s) => s.id === "general-studies");
    const units = await fullMockPools(gs);
    const drawn = [];
    for (let m = 1; m <= FULL_MOCK.count; m++) drawn.push(drawPaper(units, FULL_MOCK.gsSize));
    replaceSkipped(units, drawn);
    const sections = drawn.map((d, i) => shuffled(d, `uptgt-full:hindi:${i + 1}:gs`));
    return { gs, sections };
  });
}

/** All the papers of one subject, built together so none repeat a question. */
function buildFullMocks(paper) {
  return cachedBuild(paper.id, async () => {
    const subject = UP_TGT_PGT_SECTIONS.find((s) => s.id === paper.subject);
    const [subjectUnits, { gs, sections }] = await Promise.all([
      fullMockPools(subject),
      buildGsSections(),
    ]);
    const drawn = [];
    for (let m = 1; m <= FULL_MOCK.count; m++) {
      const a = drawPaper(subjectUnits, FULL_MOCK.subjectSize);
      if (!a.length) break;
      drawn.push(a);
    }
    replaceSkipped(subjectUnits, drawn);
    const papers = drawn.map((a, i) => ({
      subject: shuffled(a, `uptgt-full:${paper.id}:${i + 1}:subject`),
      gs: sections[i],
    }));
    return { subject, gs, papers };
  });
}

async function listFullMockPapers() {
  const built = await Promise.all(FULL_MOCK_PAPERS.map((p) => buildFullMocks(p)));
  return FULL_MOCK_PAPERS.map((p, i) => ({
    ...p,
    total: built[i].papers.reduce((a, x) => a + x.subject.length + x.gs.length, 0),
    mocks: built[i].papers.length,
  })).filter((p) => p.mocks > 0);
}

async function getFullMockPaper(topic, mockNum, lang) {
  const paper = FULL_MOCK_PAPERS.find((p) => p.id === topic.id);
  if (!paper) return [];
  const { subject, gs, papers } = await buildFullMocks(paper);
  const one = papers[mockNum - 1];
  if (!one) return [];

  const parts = [
    { rows: one.subject, section: subject },
    { rows: one.gs, section: gs },
  ];
  return parts.flatMap(({ rows, section }, i) => {
    const n = i + 1;
    const name = bi(lang, section.name, section.nameHi, true);
    const label = bi(lang, `Section ${n}: ${section.name}`, `अनुभाग ${n}: ${section.nameHi}`, true);
    return rows.map((r) => ({
      question: r.question,
      options: { A: r.option_a, B: r.option_b, C: r.option_c, D: r.option_d },
      correct: r.correct,
      explanation: r.explanation,
      sectionName: name,
      sectionIndex: n,
      sectionLabel: label,
    }));
  });
}
