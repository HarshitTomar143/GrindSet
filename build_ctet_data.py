#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
Parse the CTET Excel question banks in ./cet into JSON for the ctet_questions table.
(Run `node seed_ctet.mjs` afterwards to load these into PostgreSQL.)

This is deliberately separate from build_data.py / seed.mjs: the UPTET pipeline,
its seed_data/ output and its `questions` table are left completely untouched.

Where build_data.py normalizes aggressively (it drops anything ungradable), this
keeps every Excel row and records *why* a row is unusable, so the raw sheets can
be audited from SQL later.

Outputs:
  seed_data_ctet/manifest.json          -> per-file summary + counts
  seed_data_ctet/rows/<folder>.json     -> every parsed row for one source folder

Run:  python build_ctet_data.py   (or `npm run setup:ctet` to also seed the DB)
"""
import os, re, json, sys
import openpyxl

ROOT = os.path.dirname(os.path.abspath(__file__))
CET_DIR = os.path.join(ROOT, "cet")
OUT_DIR = os.path.join(ROOT, "seed_data_ctet")
ROW_DIR = os.path.join(OUT_DIR, "rows")

LETTERS = ["A", "B", "C", "D"]

# The four source folders, and the paper/stream each one represents.
FOLDERS = [
    ("paper 1", "ctet", "paper1", None),
    ("paper2 science", "ctet", "paper2", "science"),
    ("paper2 sst", "ctet", "paper2", "sst"),
    # Not CTET: TGT/PGT/Assistant-Professor Hindi literature PYQs. Loaded under
    # its own exam_id so it is present but trivially separable.
    ("hindi", "hindi-sahitya", None, None),
    # Same again for the TGT/PGT English literature and language PYQs.
    ("English", "english-literature", None, None),
    # General Studies: the UP-focused GS question banks (history, geography,
    # polity, economy, science, environment, ICT). One workbook per subject,
    # each with a Chapter column (see GS_PARTS). The December 2026 re-extraction
    # replaced the earlier, font-garbled set wholesale.
    ("gs", "general-studies", None, None),
    # Sanskrit for UP TGT/PGT: grammar, Mahabhashya, darshan, dharmashastra,
    # metre, linguistics, scripts, translation and pedagogy. One workbook each.
    ("sanskrit", "sanskrit", None, None),
    # Economics for UP PGT: one workbook per chapter of the syllabus (micro,
    # macro, money, international trade, public finance, growth, the Indian
    # economy and statistics). Questions and options are bilingual inline.
    ("economics", "economics", None, None),
]

# Folders whose questions are not CTET papers: their Subject column already names
# the topic (a literature chapter, a GS chapter), so canon_subject -- which maps
# onto CTET's five paper subjects -- must not touch it. Left unmapped, a GS row
# labelled "सामान्य विज्ञान" would be rewritten to "Mathematics & Science".
RAW_SUBJECT_FOLDERS = {"hindi", "English", "gs", "sanskrit", "economics"}

# Sheets that hold commentary rather than questions.
SKIP_SHEETS = {
    "breakdown", "block breakdown", "notes", "answer key", "summary",
    "info", "index", "cover-index",
}

# Byte-identical re-exports of another workbook in the same folder (verified by
# comparing question sets). Kept, but flagged so they can be excluded in one clause.
DUPLICATE_FILES = {
    "CTET_2016_Feb_Paper2_MathsScience_Extracted (1).xlsx",
    "CTET_2023_Aug_Paper2_SST_Extracted (1).xlsx",
    "CTET_2024_15DEC_Paper2_SST_extracted (1).xlsx",
    "Ras_Kavyashastra_PYQ (1).xlsx",
    # English: two second passes over booklet sections already extracted
    # (row-aligned, same answers, only the wording of the prompts differs) and
    # one byte-identical copy.
    "Comprehension_Questions (1).xlsx",
    "Synonyms_Extracted.xlsx",
    "Fill_in_the_Blanks_Questions - Copy.xlsx",
    # Economics: two passes over each of two chapters, row-aligned with the
    # same answer keys. The '(1)' exports are the later, proofread ones
    # ("घाढा" -> "घाटा", "बी. के.आर.वी. राव" -> "वी. के.आर.वी. राव"), so
    # these first passes are the ones set aside.
    "Audhyogik_niti_Industrial_Policy.xlsx",
    "Bajat_evam_Arthik_Samiksha_Budget_and_Economic_Survey.xlsx",
}

# Raw OCR dump: 504 of 606 rows have no usable options. Parsed and stored like
# everything else, but every row lands with is_gradable = false.
KNOWN_BAD = {
    "Hindi_Sahitya_Adhunik_Kal_OCR_draft.xlsx",
}

# One export wrote its data rows one column right of the header from 'Question'
# onward: 'Question' is empty, the question text sits under 'Option_A' and the
# answer letter lands in 'Summary'. The columns stay in header order, so nudging
# just the content indices along recovers every row.
CONTENT_SHIFT = {"Vyakaran_Tadbhav_Tatsam_Sankar.xlsx": 1}

# Folders whose dedup key also takes in the options. The economics booklets
# reuse bare stems ("निम्न में से सही कथन है–", "भारतीय अर्थव्यवस्था है–") for
# different questions, and print two questions on one passage whose first 200
# characters match, so the stem alone would merge questions that differ. GS
# has the same problem ("निम्नलिखित में से कौन-सा युग्म सुमेलित नहीं है?" with
# the pairs in the options) and was rebuilt from scratch, so it is keyed the
# same way. The other folders keep the stem-only key so their questions do not move.
OPTION_KEYED_FOLDERS = {"economics", "gs"}

# The economics booklets reprint some five-option papers (UPPSC, UGC NET): the
# extraction kept (a)-(d) in the option columns and appended "(e) ..." to the
# end of the question. A question keyed to (e) cannot be graded either way; for
# every other one (e) is a spare wrong option, so it is dropped rather than left
# hanging off the question as a stray line.
STRIP_OPTION_E_FOLDERS = {"economics"}
TRAILING_OPTION_E = re.compile(r"\s*\(e\)\s[^\n]*$")


# The economics index (TGT level, then PGT level) lists some topics that are not
# chapters of their own but sections inside one: the booklets print them part
# way through a chapter as "[(i) फिलिप्स (Phillips Curve)]", "[(i) करों का
# वर्गीकरण …]". Every row of such a workbook gets `part` = the index topic it
# belongs to, so lib/banks.js can hand each topic its share of the workbook.
#
# file -> (part for the rest of the workbook, [(part, from_row, pattern, unless)])
# A row goes to the first split that claims it:
#   from_row  the booklet's own section, where it keeps to its topic: every
#             row from the marker on belongs (until a later split's marker);
#   pattern   names the topic in the question or the correct answer, and picks
#             up the earlier PYQs on it — and is the whole test where the
#             booklet's section wanders into the rest of the chapter;
#   unless    a question (or its answer) that also matches this stays with the rest.
_TAX_KINDS = (
    r"प्रत्यक्ष|प्रगतिशील|प्रगामी|आनुपातिक(?!\s*वृद्धि)|प्रतिगामी|अधोगामी|GST|जी\.?\s?एस\.?\s?टी|जीएसटी"
    r"|वस्तु(एँ|एं)? (एवं|और|तथा) सेवा|VAT|वैट|मूल्य[- ]?(संवर्धित|वर्धित|वर्धक)|मॉडवैट|माडवैट|माडवेट"
    r"|यथामूल्य|मूल्यानुसार|ad valorem|विशिष्ट (कर|शुल्क|प्रशुल्क)|परिमाणपरक|उत्पाद(न)? (शुल्क|कर)"
    r"|सीमा (शुल्क|कर)|निगम कर|सम्पत्ति कर|संपत्ति कर|सम्पदा कर|उपहार कर|उत्तराधिकार कर|व्यय कर"
    r"|बिक्री ?कर|विक्रय कर|व्यापार कर|ट्रेड टैक्स|मनोरंजन कर|सेवा कर|न्यूनतम वैकल्पिक|टोबिन|Tobin"
    r"|कार्बन कर|वस्तु कर|पण्यावर्त|चुंगी|भूमि ?कर|भू-राजस्व|भूमि राजस्व|स्टाम्प शुल्क|उपकर"
    r"|Direct|Indirect|Progressive|Regressive|Proportional|Degressive"
)
_TAX_THEORY = (
    r"सिद्धान्त|सिद्धांत|त्याग|करापात|कराघात|विवर्त|स्थानांतर|स्थानान्तर|अग्र[-–]?(स्थानांतरित|अंतरित)"
    r"|अग्रगामी|करदेय|देय क्षमता|भुगतान करने की क्षमता|समता|लैफर|Laffer|उत्प्लावक|buoyancy|लोच"
    r"|मसग्रेव|Musgrave|canon|incidence|shifting|sacrifice|principle"
)
_AVERAGES = (
    r"माध्यिका|मध्यिका|मध्यका|बहुलक|भूयिष्ठक|केन्द्रीय प्रवृत्ति|केंद्रीय प्रवृत्ति|Central Tendency"
    r"|(समान्तर|समांतर|समानांतर|गणितीय|अंकगणितीय|गुणोत्तर|ज्यामितीय|ज्यामित्तीय|गुणात्मक|हरात्मक"
    r"|द्विघाती|भारित) माध्य|Median|\bMode\b|Harmonic|Geometric Mean|Arithmetic|चतुर्थक(?! विचलन)"
    r"|Quartile|दशमक|शतमक|स्थिति (सम्बन्धी|संबंधी)|औसत (गति|वर्षा|आकार)|वास्तविक औसत|सांख्यिकी(य)? औसत"
)
_NOT_AVERAGES = (
    r"प्रसरण|अपकिरण|विषमता|वैषम्य|पॉयसन|पाइसन|पायसन|द्विपद|प्रसामान्य|सामान्य बंटन|सूचकांक|परीक्षण"
    r"|जांच|जाँच|त्रुटि|प्रतिदर्श|विश्वास्यता|मूमेन्ट|मानक विचलन|प्रमाप विचलन|चतुर्थक विचलन|लॉरेंज"
    r"|लारेन्ज|काल श्रेणी|उपनति|गतिमान औसत|चल माध्य|Poisson|Binomial|Variance|Skew"
    r"|Standard Deviation|Standard Error"
)
ECONOMICS_PARTS = {
    "Mudra_Sfiti_Money_Inflation.xlsx": ("मुद्रा स्फीति", [
        ("फिलिप्स वक्र", None,
         r"फिलिप्स|फ़िलिप्स|फिलिप वक्र|Phillips|प्राकृतिक दर|natural rate|NAIRU|एन ए आई आर यू"
         r"|(स्फीति|मुद्रा प्रसार).{0,40}बेरोजगारी.{0,40}(अदला-बदली|trade-off|ट्रेड|प्रतिस्थापन)", None),
    ]),
    "Maudrik_niti_Monetary_Policy.xlsx": ("मौद्रिक नीति", [
        ("केन्द्रीय एवं वाणिज्यिक बैंक", 136,
         r"बेसल|बेसेल|Basel|नरसिंहम|नरसिम्हम|Narasimham|साख (सृजन|निर्माण)|साख का सृजन|साख-सृजन"
         r"|Credit Creation|राष्ट्रीयकरण|nationali|व्यापारिक बैंक|व्यावसायिक बैंक",
         # Monetary-policy PYQs whose answer happens to be about banks.
         r"साख नि(य|यन्)त्रण|साख नियंत्रण|तरलता अनुपात|खुले बाजार"),
    ]),
    "Antarrashtriya_vyapar_ke_siddhant_Theory_of_International_Trade.xlsx": (
        "अन्तर्राष्ट्रीय व्यापार के सिद्धांत", [
            ("व्यापार की शर्तें", None,
             r"व्यापार की शर्त|व्यापार की अंतर्राष्ट्रीय शर्त|व्यापार शर्त|व्यापार[-–]शर्त"
             r"|व्यापार की (आय|एकल|शुद्ध|सकल)|Terms of Trade|प्रेबिश|प्रेबिस|प्रेविस|Prebisch"
             r"|प्रस्ताव वक्र|ऑफर वक्र|Offer Curve|आय शर्त|पारस्परिक मा(ँ|ं)ग|Reciprocal Demand", None),
        ]),
    "Videshi_Vinimay_Dare_Foreign_Exchange_Rate.xlsx": ("विदेशी विनिमय दरें", [
        ("अवमूल्यन", None,
         r"अवमूल्यन|Devaluation|devalu|मार्शल[- ,]*लर्नर|Marshall[- ]*Lerner|J[- ]?वक्र|जे वक्र"
         r"|J[- ]?curve|अधिमूल्य|मूल्य ?ह्रास", None),
    ]),
    "Arthik_vikas_evam_samvriddhi.xlsx": ("आर्थिक विकास एवं संवृद्धि", [
        ("पंचवर्षीय योजनाएँ", 240,
         r"पंचवर्षीय|पञ्चवर्षीय|योजना आयोग|Planning Commission|Five[- ]Year Plan|नीति आयोग|NITI Aayog"
         r"|योजना अवकाश|Plan Holiday|अनवरत योजना|Rolling Plan|वार्षिक योजना"
         r"|(पहली|प्रथम|दूसरी|द्वितीय|तीसरी|तृतीय|चौथी|पाँचवीं|पांचवीं|छठी|सातवीं|आठवीं|नौवीं|नवीं"
         r"|दसवीं|ग्यारहवीं|बारहवीं) (पंचवर्षीय )?योजना", None),
    ]),
    "Audhyogik_niti_Industrial_Policy (1).xlsx": ("औद्योगिक नीति", [
        ("सूक्ष्म, लघु एवं मध्यम उद्योग", None,
         r"सूक्ष्म|लघु|कुटीर|MSME|एम\.?एस\.?एम\.?ई|Small Scale|ग्रामोद्योग|खादी|हथकरघा|आबिद हुसैन", None),
    ]),
    "Kararopan_ke_Siddhant_Theory_of_Taxation.xlsx": ("करारोपण के सिद्धांत", [
        ("करों का वर्गीकरण", None, _TAX_KINDS, _TAX_THEORY),
    ]),
    "Sarvajanik_Rin_Public_Debt.xlsx": ("सार्वजनिक ऋण", [
        ("वित्त आयोग", 30, r"वित्त आयोग|वित्त अयोग|Finance Commission", None),
    ]),
    "Jansankhya_and_Jansankhya_niti.xlsx": ("जनसंख्या एवं जनसंख्या नीति", [
        ("जनसंख्या के सिद्धांत", None,
         r"माल्थस|Malthus|संक्रमण|Transition|अनुकूलतम|इष्टतम|आदर्श जनसंख्या|Optimum|सिद्धान्त|सिद्धांत"
         r"|Theory|डाल्टन|डॉल्टन|कुसमायोजन|प्रकृति की दावत|लॉजिस्टिक|logistic", None),
    ]),
    "Sankhyaki_Arth_and_Mahatva.xlsx": ("सांख्यिकी: अर्थ एवं महत्व", [
        ("सह सम्बन्ध", None,
         r"सहसम्बन्ध|सह-सम्बन्ध|सह सम्बन्ध|सहसंबंध|सह-संबंध|सह संबंध|सह-सम्बंध|सहसम्बंध|Correlation"
         r"|Corelation|प्रतीपगमन|प्रतिगमन|समाश्रय|प्रतिश्रयण|Regression|स्पीयरमैन|Spearman"
         r"|कोटि (अन्तर|अंतर|सह)|6Σ|निर्धारण गुणांक|determination|b[̂]?xy|b[̂]?yx|rxy", None),
        ("केन्द्रीय प्रवृत्ति की मापें", None, _AVERAGES, _NOT_AVERAGES),
    ]),
}
ECONOMICS_PARTS = {
    f: (rest, [(p, start, re.compile(pat, re.I), unless and re.compile(unless, re.I))
               for p, start, pat, unless in splits])
    for f, (rest, splits) in ECONOMICS_PARTS.items()
}


def index_part(row):
    """The economics index topic a row of a split workbook belongs to, else None."""
    entry = ECONOMICS_PARTS.get(row["source_file"])
    if not entry:
        return None
    rest, splits = entry
    n = row["source_row"]
    answer = row["option_" + row["correct"].lower()] if row["correct"] else None
    text = row["question"] + " " + (answer or "")
    for i, (part, start, pattern, unless) in enumerate(splits):
        later = [s for _, s, _, _ in splits[i + 1:] if s]
        if start and n >= start and not any(n >= s > start for s in later):
            return part
        if pattern.search(text) and not (unless and unless.search(text)):
            return part
    return rest


# Three GS booklets cover more than one syllabus topic, and their Chapter
# column says which: every row of such a workbook gets `part` = the syllabus
# topic its chapter belongs to (lib/banks.js names that part), while the raw
# chapter stays in subject_name. The chapter headings are breadcrumbs as the
# extraction printed them ("भारत का भूगोल (INDIAN GEOGRAPHY) › सामान्य परिचय …",
# "… - Continued"), so they are matched by pattern, first match wins; anything
# unmatched takes the workbook's default part. A workbook listed with no
# patterns goes whole into a part it shares with a chapter of another booklet.
#
# file -> (default part, [(part, chapter pattern)])
GS_PARTS = {
    "UPPSC_Indian_Geography_MCQs.xlsx": ("भौतिक भूगोल", [
        ("वन्यजीव अभयारण्य एवं राष्ट्रीय उद्यान", r"राष्ट्रीय उद्यान"),
        ("जनसंख्या एवं जनजातियाँ", r"जनजाति"),
        ("प्रमुख अनुसंधान संस्थान", r"अनुसंधान"),
        ("आर्थिक भूगोल",
         r"सिंचाई|परियोजना|ऊर्जा संसाधन|खनिज|कोयला|लौह अयस्क|बॉक्साइट|अभ्रक|सीसा|मैंगनीज"
         r"|परिवहन|बंदरगाह|हवाई अड्डे|तेल शोधन|परमाणु संयंत्र|अंतरिक्ष केन्द्र|ताप विद्युत|उद्योग"),
        # The booklet's long loose run of mixed questions.
        ("भूगोल — विविध", r"^सामान्य ज्ञान"),
    ]),
    "Samanya_Vigyan_Prodyogiki_MCQs.xlsx": ("भौतिक विज्ञान", [
        # The booklet's computer chapter belongs to syllabus unit 8.
        ("कम्प्यूटर एवं सूचना प्रौद्योगिकी", r"कंप्यूटर|कम्प्यूटर"),
        ("अंतरिक्ष, रक्षा एवं जैव प्रौद्योगिकी", r"अंतरिक्ष|रक्षा|जैव प्रौद्योगिकी|जैव-प्रौद्योगिकी"),
        ("रसायन विज्ञान",
         r"रसायन|अम्ल|परमाणु संरचना|धातु|अपमार्जक|उर्वरक|पेट्रोलियम|ईंधन|रेडियो सक्रियता"),
        ("जीव विज्ञान",
         r"जीव विज्ञान|कोशिका|जैव विकास|वर्गिकी|प्राणी|मानव|अंत:स्रावी|हार्मोन|रक्त|उत्सर्जन"
         r"|श्वसन|तंत्रिका|कंकाल|जनन|विटामिन|रोग|पादप|आर्थिक महत्व के जीव"),
    ]),
    "UPPSC_Environment_Ecology_MCQs.xlsx": ("पर्यावरण — विविध", [
        ("वन्यजीव अभयारण्य एवं राष्ट्रीय उद्यान", r"राष्ट्रीय उद्यान|अभयारण्य"),
        ("पारिस्थितिकी एवं जैव विविधता", r"एक परिचय|पारिस्थितिकी|जैव विविधता"),
        ("प्रदूषण एवं संसाधन संरक्षण", r"प्रदूषण|ऊर्जा संसाधन|जल संरक्षण"),
        ("जलवायु परिवर्तन, सम्मेलन एवं संधियाँ",
         r"जलवायु|ओजोन|सम्मेलन|प्रोटोकॉल|आंदोलन|संगठन"),
    ]),
    # Joins the science booklet's computer chapter (syllabus unit 8).
    "Computer_Internet_Terminology_MCQs.xlsx": ("कम्प्यूटर एवं सूचना प्रौद्योगिकी", []),
    # Joins the geography booklet's tribes chapter. Its PDF prints no answer
    # key, so none of its rows grade yet.
    "Bhartiya_Jansankhya_Questions.xlsx": ("जनसंख्या एवं जनजातियाँ", []),
}
GS_PARTS = {
    f: (rest, [(p, re.compile(pat)) for p, pat in splits])
    for f, (rest, splits) in GS_PARTS.items()
}


def gs_part(row):
    """The GS syllabus topic a row of a split workbook belongs to, else None."""
    entry = GS_PARTS.get(row["source_file"])
    if not entry:
        return None
    rest, splits = entry
    chapter = row["subject_name"] or ""
    for part, pattern in splits:
        if pattern.search(chapter):
            return part
    return rest


# The Ancient History booklet's extraction put a short topic title on its own
# line above most questions ("भीमबेटका गुफा की खोज\nनिम्नलिखित में से किस …
# 'भीमबेटका गुफा' को देखा …"). Where the question underneath repeats the title
# the title comes off; where it carries context the question leaves out
# ("पूर्व पाषाण काल के मानव के बारे में सही तथ्य\nनिम्नलिखित में से कौन-सा
# तथ्य सही है?") it stays as the question's opening line. A title over a match
# list ("गुप्त शासक और उनकी रानियाँ\nसूची-I …") is the only prompt, so it stays.
GS_TITLED_FILES = {"Ancient_History_MCQs.xlsx"}
# A first line that ends like an instruction ("… व्यवस्थित कीजिए-") leads into
# the question's own list; one that ends in "?" may still be a title repeated
# word for word underneath.
INSTRUCTION_END = re.compile(r"[:।\-—–]\s*$|(करें|कीजिए|कीजिये|चुनिए)\s*$")
SENTENCE_END = re.compile(r"[?:।\-—–]\s*$|(करें|कीजिए|कीजिये|चुनिए)\s*$")
LIST_START = re.compile(
    r"^\s*(सूची|कूट|स्थल\s*[-–]|\(?\d+[\.\)]|\(?[A-Da-d][\.\)]|\(?[ivx]+\))")
STATEMENT_START = re.compile(r"^\s*(अभि)?कथन|^\s*कारण")
# The same booklet's Jain and Buddhism chapters kept the PDF's line wraps, so a
# sentence breaks off mid-way ("… जैन संघ के प्रमुख बनने का\nवर्णन है?"). A
# line that long with no closing punctuation is joined to the next.
WRAP_MIN = 60
# OCR read the Roman numeral II as "11": "सूची-11", "सूची 11".
LIST_TWO = re.compile(r"सूची([\s\-–]*)11\b")
# The code instruction run onto the last item of a list ("4. स्वामी विवेकानन्द
# नीचे दिये गये कूट में से …") goes back onto a line of its own — unless the
# item line is itself the sentence that leads into it ("… व्यवस्थित कीजिए और
# नीचे दिए गए कूट से …").
GLUED_INSTRUCTION = re.compile(
    r"^([ \t]*(?:\(?\d+[\.\)]|\(?[A-D][\.\)]|\(?[IVX]+[\.\)])[^\n]*?\S)(?<!और)(?<!तथा)(?<!एवं)"
    r"[ \t]+(नीचे[ \t]+दि[एय]े?[ \t]+ग[एय]े?[^\n]*)$", re.M)
# The exam year printed above an explanation, split off from its source line.
STRAY_YEAR = re.compile(r"^\s*(?:19|20)\d{2}\s*\n")
# Words the OCR mangled the same way wherever they occur.
GS_WORDS = [
    ("सिन्धिग", "स्निफिंग"), ("सूर्पिग", "स्पूफिंग"), ("बैकडोस", "बैकडोर"),
    ("ममतल्य", "समतुल्य"), ("क्रियावेसी", "फ्रीक्वेंसी"), ("आइडेटिकेशन", "आइडेंटिफिकेशन"),
    ("रिमेट", "रिमोट"), ("बायरलेस", "वायरलेस"), ("सीधी वृद्धि", "सीधी दृष्टि"),
    ("स्काई डाइव", "स्काई ड्राइव"), ("विकासित", "विकसित"),
]
# "… निम्नलिखित में से कौन से\nकथन सत्य हैं?" — a wrapped stem.
WRAPPED_WHICH = re.compile(r"(कौन[- ]?(?:सा|से|सी)(?:/(?:से|सी))?)[ \t]*\n[ \t]*(कथन)")
# A table row printed with Markdown's outer bars: "| A. कटक | 1. गोदावरी |".
TABLE_ROW = re.compile(r"^[ \t]*\|[ \t]*(.*?)[ \t]*\|[ \t]*$", re.M)
LIST_ITEM_LETTER = re.compile(r"^\(?[A-D][\.\)]")
LIST_ITEM_OTHER = re.compile(r"^\(?(\d+|[ivx]+|[IVX]+)[\.\)]")
# A column heading ("सूची-II (महत्वपूर्ण योगदान/कार्य)"), not the instruction
# line that also opens with सूची ("सूची-1 को सूची-II से सुमेलित कीजिए …").
LIST_HEADER = re.compile(r"^सूची(?!.*(सुमेल|मिला|कीजि|चुनि))")


def regroup_lists(question):
    """A match list printed row by row ("A. डलहौजी\n1. स्थायी बन्दोबस्त\nB. …")
    back into its two columns: List-I's items under its heading, then List-II's,
    as the rest of the bank prints them. Anything else is left alone."""
    lines = question.split("\n")
    kinds = []
    for line in lines:
        t = line.strip()
        kinds.append("H" if LIST_HEADER.match(t) else "L" if LIST_ITEM_LETTER.match(t)
                     else "N" if LIST_ITEM_OTHER.match(t) else ".")
    items = [i for i, k in enumerate(kinds) if k in "LN"]
    if len(items) < 6:
        return question
    lo, hi = items[0], items[-1]
    while lo > 0 and kinds[lo - 1] == "H":
        lo -= 1
    region = kinds[lo:hi + 1]
    seq = "".join(k for k in region if k in "LN")
    if "." in region or seq.count("LN") + seq.count("NL") < 5:
        return question
    headers = []
    for i in range(lo, hi + 1):
        if kinds[i] == "H" and lines[i].strip() not in headers:
            headers.append(lines[i].strip())
    if len(headers) not in (0, 2):
        return question
    first = region[next(j for j, k in enumerate(region) if k in "LN")]
    second = "N" if first == "L" else "L"
    col = lambda k: [lines[i] for i in range(lo, hi + 1) if kinds[i] == k]
    block = (headers[:1] + col(first) + headers[1:] + col(second))
    return "\n".join(lines[:lo] + block + lines[hi + 1:])


def strip_title(question):
    lines = question.split("\n")
    if len(lines) < 2:
        return question
    title, rest = lines[0].strip(), "\n".join(lines[1:])
    if len(title) > 64 or INSTRUCTION_END.search(title) or LIST_START.match(lines[1]):
        return question
    # A title word is repeated if the question has it, give or take an ending
    # ("कलाकृतियाँ" / "कलाकृतियों").
    words = [w for w in re.findall(r"[\u0900-\u097F\w]+", title) if len(w) > 2]
    repeated = [w for w in words if w[:max(3, len(w) - 2)] in rest]
    if words and len(repeated) / len(words) >= 0.6:
        return rest.strip()
    return question


def unwrap(question):
    lines = question.split("\n")
    out = [lines[0]]
    for line in lines[1:]:
        prev = out[-1].rstrip()
        if (len(prev) >= WRAP_MIN and not SENTENCE_END.search(prev)
                and line.strip() and not LIST_START.match(line)
                and not STATEMENT_START.match(line)):
            out[-1] = prev + " " + line.strip()
        else:
            out.append(line)
    return "\n".join(out)


# Rows of the GS booklets that cannot be asked as printed, by workbook and
# Excel row, with the reason (stored as skip_reason; is_gradable goes false).
GS_BROKEN = {
    # "सही कालानुक्रम\nकूट:" — the events to put in order were lost.
    ("Ancient_History_MCQs.xlsx", 467): "events to order lost in extraction",
    # The stem came out garbled ("शैक्षिक/शिक्षित पुस्तक का नाम …") and the
    # title above it names the answer.
    ("Ancient_History_MCQs.xlsx", 436): "question text garbled",
    # List-II prints "आउटपुट डिवाइस" and "इनपुट डिवाइस" twice each, and the
    # explanation itself concludes that no option is right.
    ("ICT_Educational_Technology_MCQs.xlsx", 95): "no option is correct",
    # "सबसे तीव्र से सबसे तीहरा" (fastest to slowest), keyed slowest first — a
    # garbled copy of ICT row 4, which asks slowest to fastest.
    ("Computer_Internet_Terminology_MCQs.xlsx", 116): "stem contradicts its key",
    ("ICT_Educational_Technology_MCQs.xlsx", 127): "stem contradicts its key",
    # Trans fats: three of the four statements are true.
    ("Samanya_Vigyan_Prodyogiki_MCQs.xlsx", 781): "more than one option is correct",
    # "प्राकृतिक रेशम का एक स्रोत" with four elements as options: the stem lost
    # what it was asking.
    ("Samanya_Vigyan_Prodyogiki_MCQs.xlsx", 451): "question text garbled",
    # The terminology booklet's copy of ICT row 95 (no option is correct).
    ("Computer_Internet_Terminology_MCQs.xlsx", 84): "no option is correct",
}

# Corrections to GS rows, by workbook and Excel row: (field, wrong, right).
# Applied after the dedup key is taken; one whose wrong text is gone stops the
# build, so a re-exported workbook cannot silently drop it.
GS_FIXES = {
    # The three words to slot in lost their numbers, which the options use.
    ("Computer_Internet_Terminology_MCQs.xlsx", 55): [
        ("question", "पूरा करें: मानकों\nतरंगों\nउपकरणों\n",
         "पूरा करें:\n1. मानकों\n2. तरंगों\n3. उपकरणों\n"),
    ],
    # Keyed (a) 3,1,2,4, but the explanation's own dates give राममोहन राय
    # (1772), देवेन्द्रनाथ टैगोर (1817), केशवचन्द्र सेन (1838), विवेकानन्द
    # (1863): option (b) 3,2,1,4.
    ("Adhunik_Bharat_Ka_Itihas_Question_Bank.xlsx", 175): [
        ("correct", "A", "B"),
        ("correct_text", "3, 1, 2, 4", "3, 2, 1, 4"),
    ],
    # PMJJBY's premium was raised from ₹330 to ₹436 a year from 1 June 2022;
    # the options already carry the new figure.
    ("Indian_Economy_MCQs.xlsx", 382): [
        ("correct", "C", "D"),
        ("correct_text", "₹330", "₹436"),
        ("explanation", "वार्षिक प्रीमियम राशि ₹330 है।",
         "वार्षिक प्रीमियम राशि 1 जून, 2022 से ₹436 है (इससे पहले ₹330 थी)।"),
    ],
    # The UPSC question is about the Cabinet (मंत्रिमण्डल), as the explanation
    # says; OCR printed विधानमण्डल in three options.
    ("Indian_Polity_MCQs.xlsx", 299): [
        ("option_b", "विधानमण्डल का प्रावधान", "मंत्रिमण्डल का प्रावधान"),
        ("option_c", "विधानमण्डल की सदस्यता", "मंत्रिमण्डल की सदस्यता"),
        ("option_d", "विधानमण्डल का लोकप्रिय", "मंत्रिमण्डल को लोकप्रिय"),
        ("correct_text", "विधानमण्डल", "मंत्रिमण्डल"),
    ],
    ("Indian_Polity_MCQs.xlsx", 966): [
        ("option_d", "जान और बुद्धि", "ज्ञान और बुद्धि"),
    ],
    # The question says March 2016; the explanation misprints the year.
    ("UPPSC_Environment_Ecology_MCQs.xlsx", 121): [
        ("explanation", "मार्च, 2025", "मार्च, 2016"),
    ],
    # The assertion lost its label and option (a) its first half.
    ("Samanya_Vigyan_Prodyogiki_MCQs.xlsx", 450): [
        ("question", "कहा गया है। खुले में", "कहा गया है।\nअभिकथन (A) : खुले में"),
        ("option_a", "की सही व्याख्या करता है",
         "(A) और (R) दोनों सत्य हैं और (R), (A) की सही व्याख्या करता है"),
    ],
    # "गेहूं, गेहूं में …": the rust disease (गेरुई) read as the crop.
    ("Samanya_Vigyan_Prodyogiki_MCQs.xlsx", 957): [
        ("option_a", "गेहूं, गेहूं में", "गेरुई, गेहूं में"),
    ],
    ("Samanya_Vigyan_Prodyogiki_MCQs.xlsx", 1102): [
        ("question", "साइबर' आक्रमण", "'साइबर' आक्रमण"),
    ],
    # A title that names the answer (अशोक).
    ("Ancient_History_MCQs.xlsx", 219): [
        ("question", "अशोक के साम्राज्य में सम्मिलित\n", ""),
    ],
    # The fourth option is the extractor's note that the PDF cut it off.
    ("Ancient_History_MCQs.xlsx", 137): [
        ("option_d", "(PDF में अपूर्ण)", ""),
    ],
    # The figure is only the two pins hanging apart; the question stands without it.
    ("Samanya_Vigyan_Prodyogiki_MCQs.xlsx", 201): [
        ("question", "\n(चित्र)", ""),
    ],
}


def tidy_gs(row):
    """Booklet artefacts off the question, then the corrections."""
    q = row["question"]
    if row["source_file"] in GS_TITLED_FILES:
        q = unwrap(strip_title(q))
    q = LIST_TWO.sub(r"सूची\1II", q)
    q = GLUED_INSTRUCTION.sub(r"\1\n\2", q)
    q = WRAPPED_WHICH.sub(r"\1 \2", q)
    q = TABLE_ROW.sub(r"\1", q)
    row["question"] = regroup_lists(q)
    if row["explanation"]:
        row["explanation"] = STRAY_YEAR.sub("", row["explanation"])
    for field in ("question", "option_a", "option_b", "option_c", "option_d", "explanation"):
        for wrong, right in GS_WORDS:
            if row[field] and wrong in row[field]:
                row[field] = row[field].replace(wrong, right)
    for field, wrong, right in GS_FIXES.get((row["source_file"], row["source_row"]), []):
        if wrong not in (row[field] or ""):
            sys.exit(f"GS_FIXES no longer applies: {row['source_file']} row "
                     f"{row['source_row']} {field} has no {wrong!r}")
        row[field] = row[field].replace(wrong, right) or None
    broken = GS_BROKEN.get((row["source_file"], row["source_row"]))
    if broken and row["is_gradable"]:
        row["is_gradable"], row["skip_reason"] = False, broken


# The booklets open a sub-section by printing its heading inside the first
# question: "[(ii) ब्याज के सिद्धांत (Theory of Interest)] According to …".
# index_part() has already placed the row (by row number), so the heading comes
# off the text a student sees (a reviewer flagged it in mock 1 Q77, mock 3 Q83).
SECTION_HEADING = re.compile(r"^\s*\[\s*\((?:i{1,3}|iv|v)\)[^\]\n]*\]\s*")

# Some questions still carry the source paper's instruction to candidates —
# "[निर्देश-भाग-I में चार प्रश्न … OMR उत्तर-पत्रक …]" (mock 1 Q74). Only a
# one-line bracket comes off: where the bracket runs on to hold a passage the
# question needs ("[निर्देश : निम्नलिखित परिच्छेद को पढ़िए …"), it stays.
EXAM_INSTRUCTION = re.compile(r"^\s*\[\s*(?:निर्देश|Directions?)[^\]\n]*\]\s*", re.I)

# Corrections from the full-mock review rounds, by workbook and Excel row:
# (field, wrong text, right text). Applied after the dedup key is taken, so a
# fix never moves a question; one whose wrong text is gone stops the build, so
# a re-exported workbook cannot silently drop it.
ECONOMICS_FIXES = {
    # Mock 1 Q36: "Sigmal effect" in List-II.
    ("Arthik_samridhi_ke_siddhant.xlsx", 5): [
        ("question", "Sigmal effect", "Sigma effect"),
    ],
    # Mock 3 Q83: the heading (above) and "Desire o hoard".
    ("Vitaran_ke_Siddhant_Theory_of_Distribution.xlsx", 129): [
        ("option_b", "Desire o hoard", "Desire to hoard"),
    ],
    # Typos seen while checking that review: mock 5 Q36 "नियात", Q77 "जायगा".
    ("Bhugtan_Santulan_Balance_of_Payment.xlsx", 39): [
        ("option_a", "नियात", "निर्यात"),
        ("correct_text", "नियात", "निर्यात"),
    ],
    ("Vitaran_ke_Siddhant_Theory_of_Distribution.xlsx", 60): [
        ("option_c", "जायगा", "जाएगा"),
    ],
    # The one sub-section heading printed without its brackets.
    ("Sarvajanik_Rin_Public_Debt.xlsx", 30): [
        ("question", "(i) वित्त आयोग (Finance Commission)\n", ""),
    ],
}


def tidy_economics(row):
    """Headings and instructions off the question, then the reviewers' corrections."""
    for strip in (SECTION_HEADING, EXAM_INSTRUCTION):
        row["question"] = strip.sub("", row["question"]) or row["question"]
    for field, wrong, right in ECONOMICS_FIXES.get((row["source_file"], row["source_row"]), []):
        if wrong not in (row[field] or ""):
            sys.exit(f"ECONOMICS_FIXES no longer applies: {row['source_file']} row "
                     f"{row['source_row']} {field} has no {wrong!r}")
        row[field] = row[field].replace(wrong, right)


def dedup_key(question, opts, folder):
    norm = lambda s: re.sub(r"\s+", "", (s or "").lower())
    key = norm(question)[:200]
    if folder in OPTION_KEYED_FOLDERS:
        key += "|" + "|".join(norm(opts[L])[:60] for L in LETTERS)
    return key


def slug(s):
    s = re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")
    return s or "x"


def clean(v):
    if v is None:
        return ""
    return str(v).strip()


def combine(a, b):
    """Combine an English/Hindi pair into one display string.

    Uses ' / ' because lib/lang.js splits bilingual text on /\\s+\\/\\s+/.
    """
    a, b = clean(a), clean(b)
    if a and b and a != b:
        return a + " / " + b
    return a or b


def parse_correct(raw, options):
    """Extract the answer letter (A-D) from a messy answer cell.

    Same rules as build_data.py so both banks grade identically.
    """
    s = clean(raw)
    if not s:
        return None
    m = re.match(r"^\(?\s*([ABCDabcd])\s*\)?\s*([:\.\)\-–—]|$)", s)
    if m:
        return m.group(1).upper()
    m = re.search(r"option\s*([ABCDabcd])", s, re.I)
    if m:
        return m.group(1).upper()
    m = re.match(r"^([ABCDabcd])\b", s)
    if m:
        return m.group(1).upper()
    target = re.sub(r"\s+", "", s.lower())
    best, best_letter = 0, None
    for L in LETTERS:
        opt = re.sub(r"\s+", "", clean(options.get(L)).lower())
        if not opt:
            continue
        if opt in target or target in opt:
            if len(opt) > best:
                best, best_letter = len(opt), L
    return best_letter


# ---------------------------------------------------------------- headers ---

# Column names that mark a row as the real header row.
HEADER_HINTS = {
    "question", "question (english)", "q.no", "q.no.", "q_no", "s_no", "row_id",
    "subject", "section", "part", "correct_answer", "correct answer", "answer",
    "correct option",
    "option_a", "option (a)", "option a", "option a (english)", "topic",
}


def find_header(ws, maxscan=6):
    """Return (row_number, {normalized header: column index}).

    Several workbooks put a title banner on row 1, so the header row is found by
    scanning rather than assumed.
    """
    best = (None, {}, 0)
    for i, row in enumerate(ws.iter_rows(min_row=1, max_row=maxscan, values_only=True), start=1):
        m, score = {}, 0
        for idx, h in enumerate(row):
            h = re.sub(r"\s+", " ", clean(h)).lower()
            if not h:
                continue
            m.setdefault(h, idx)
            if h in HEADER_HINTS:
                score += 1
        if score > best[2]:
            best = (i, m, score)
    return best[0], best[1]


def find(m, *names):
    for nm in names:
        if nm in m:
            return m[nm]
    return None


def cell(row, idx):
    if idx is None or idx >= len(row):
        return ""
    return clean(row[idx])


def detect_schema(m):
    """Classify a header map into one of the six layouts in the cet/ folder."""
    if "question (english)" in m and "options (english)" in m:
        return "E"   # bilingual, all four options in a single cell
    if "question (english)" in m:
        return "D"   # bilingual, paired columns, one sheet per subject
    if "option (a)" in m or ("section" in m and ("q.no" in m or "q.no." in m)):
        return "C"   # 'solved paper' export
    if "row_id" in m and "version_note" in m:
        return "A"   # standard extraction export
    if "row_id" in m:
        return "F"   # hindi-literature export (Topic / Source_Exam)
    if "s_no" in m or "subject" in m:
        return "B"   # compact export
    return "G"       # anything else; parsed with the generic column aliases


# ------------------------------------------------------------ canonicalise ---

def language_code(raw):
    """Normalize ~15 spellings of the Language column into one token."""
    n = clean(raw).lower()
    if not n or n in ("n/a", "na", "-"):
        return "na"
    has_hi = "hindi" in n or "हिन" in n
    has_en = "english" in n or "eng/" in n or "अंग्रेज" in n
    if "bilingual" in n or (has_hi and has_en):
        return "bilingual"
    if "sanskrit" in n or "संस्कृत" in n:
        return "sanskrit"
    if has_hi:
        return "hindi"
    if has_en:
        return "english"
    return "na"


LANG_SUBJECT = {
    "hindi": "Hindi",
    "english": "English",
    "sanskrit": "Sanskrit",
}


def canon_subject(raw, lang_raw, folder):
    """Map a raw Subject/Section/Part label onto a canonical subject name.

    Two folder-specific rules matter:
      * 'Language-I' / 'Language-II' name no language at all -- the Language
        column has to resolve them.
      * every 'Environmental Studies' label in paper2 sst is really the Social
        Studies section (verified against the question text); Paper 2 has no EVS.
    """
    n = re.sub(r"\s+", " ", clean(raw)).lower()

    if "child" in n or "pedagog" in n or "बाल" in n or re.search(r"\bcdp\b", n):
        return "Child Development & Pedagogy"
    if "sanskrit" in n or "संस्कृत" in n:
        return "Sanskrit"
    if "hindi" in n or "हिन्दी" in n or "हिंदी" in n:
        return "Hindi"
    if "english" in n or "अंग्रेज" in n:
        return "English"
    # 'social' is tested before 'science' so that the very common label
    # 'Social Studies / Social Science' does not fall through to Maths & Science.
    if "social" in n or "सामाजिक" in n:
        return "Social Studies"
    if "science" in n or "विज्ञान" in n:
        return "Mathematics & Science"
    if "math" in n or "गणित" in n:
        return "Mathematics & Science" if folder != "paper 1" else "Mathematics"
    if "environment" in n or "evs" in n or "पर्यावरण" in n:
        return "Social Studies" if folder == "paper2 sst" else "Environmental Studies"
    if re.search(r"language\s*-?\s*(i{1,2}|1|2)\b", n):
        mapped = LANG_SUBJECT.get(language_code(lang_raw))
        if mapped:
            return mapped
    return clean(raw)


# Workbooks with no Subject/Section/Part column at all: the subject has to come
# from the printed question number. Bands below were read off the question text
# at each boundary -- note this paper runs CDP/Maths/EVS *before* the languages,
# which is not the order the CTET blueprint prints, so this cannot be generalized.
QNO_BANDS = {
    "CTET_2023_Paper1_Questions.xlsx": [
        (1, 30, "Child Development & Pedagogy"),
        (31, 60, "Mathematics"),
        (61, 90, "Environmental Studies"),
        (91, 120, None),   # Language I  -- language read from the question text
        (121, 150, None),  # Language II -- language read from the question text
    ],
}

# Language-paper rows in those workbooks are prefixed '[English]', '[हिन्दी …]',
# '[संस्कृत …]'. Blocks are contiguous, so an untagged row inherits the last tag.
LANG_TAG = re.compile(r"^\s*\[([^\]]{0,40})\]")


def tag_language(question):
    m = LANG_TAG.match(question or "")
    if not m:
        return None
    tag = m.group(1).lower()
    if "संस्कृत" in tag or "sanskrit" in tag:
        return "Sanskrit"
    if "हिन्दी" in tag or "हिंदी" in tag or "hindi" in tag:
        return "Hindi"
    if "english" in tag:
        return "English"
    return None


def band_subject(filename, s_no, question, carried):
    """Subject for a workbook that has no subject column. Returns (name, carried)."""
    bands = QNO_BANDS.get(filename)
    if not bands or not re.fullmatch(r"\d+", clean(s_no)):
        return None, carried
    n = int(s_no)
    for lo, hi, name in bands:
        if lo <= n <= hi:
            if name:
                return name, carried
            found = tag_language(question) or carried
            return found, found
    return None, carried


MONTHS = ["jan", "feb", "march", "mar", "apr", "may", "jun", "july", "jul",
          "aug", "sep", "oct", "nov", "dec"]


def parse_exam(filename):
    """Pull (year, session) out of a filename like CTET_2024_Dec_Paper1..."""
    year = None
    m = re.search(r"(19|20)\d{2}", filename)
    if m:
        year = int(m.group(0))
    session = None
    low = filename.lower()
    for mon in MONTHS:
        if re.search(r"[_\s\-]" + mon + r"(?![a-z])", low):
            session = mon.capitalize()
            break
    return year, session


# ----------------------------------------------------------------- parsing ---

OPT_SPLIT = re.compile(r"\(\s*([abcd])\s*\)\s*", re.I)


def split_options_blob(text):
    """Schema E keeps all four options in one cell: '(a) x\\n(b) y\\n(c) z'."""
    out = {L: "" for L in LETTERS}
    s = clean(text)
    if not s:
        return out
    parts = OPT_SPLIT.split(s)
    # parts = [pre, letter, body, letter, body, ...]
    for i in range(1, len(parts) - 1, 2):
        L = parts[i].upper()
        if L in out:
            out[L] = parts[i + 1].strip().strip("\n")
    return out


def parse_sheet(ws, sheet_name, ctx):
    """Yield one dict per Excel row in a question sheet."""
    hrow, m = find_header(ws)
    if not m:
        return []
    schema = detect_schema(m)

    q_i = find(m, "question", "प्रश्न")
    q_en_i = find(m, "question (english)")
    q_hi_i = find(m, "प्रश्न (हिन्दी)", "question (hindi)")
    if q_i is None and q_en_i is None:
        return []

    # answer: prefer an explicit letter column, keep the prose one separately
    if "key" in m:
        ans_i = m["key"]
        text_i = find(m, "correct option text", "answer")
    else:
        ans_i = find(m, "correct_answer", "correct answer", "answer / उत्तर",
                     "answer", "correct option")
        text_i = find(m, "correct option text", "correct answer text", "answer text")

    exp_i = find(m, "explanation", "summary", "explanation_summary",
                 "explanation / व्याख्या (हिन्दी)", "explanation / summary")
    exp_en_i = find(m, "explanation (english)")
    exp_hi_i = find(m, "व्याख्या (हिन्दी)", "explanation (hindi)")

    opt_i = {L: find(m, f"option_{L.lower()}", f"option ({L.lower()})",
                     f"option {L.lower()}") for L in LETTERS}
    opt_en_i = {L: find(m, f"option {L.lower()} (english)") for L in LETTERS}
    opt_hi_i = {L: find(m, f"विकल्प {L.lower()} (हिन्दी)") for L in LETTERS}
    blob_en_i = find(m, "options (english)")
    blob_hi_i = find(m, "विकल्प (हिन्दी)")

    # Meta columns stay put; only the content columns are offset.
    shift = CONTENT_SHIFT.get(ctx["file"], 0)
    if shift:
        sh = lambda i: None if i is None else i + shift
        q_i, q_en_i, q_hi_i = sh(q_i), sh(q_en_i), sh(q_hi_i)
        ans_i, text_i = sh(ans_i), sh(text_i)
        exp_i, exp_en_i, exp_hi_i = sh(exp_i), sh(exp_en_i), sh(exp_hi_i)
        opt_i = {L: sh(v) for L, v in opt_i.items()}
        opt_en_i = {L: sh(v) for L, v in opt_en_i.items()}
        opt_hi_i = {L: sh(v) for L, v in opt_hi_i.items()}
        blob_en_i, blob_hi_i = sh(blob_en_i), sh(blob_hi_i)

    meta = {
        "row_id": find(m, "row_id"),
        "s_no": find(m, "s_no", "q.no", "q.no.", "q_no", "q.no. / प्र.सं.", "q no."),
        # The GS booklets name the chapter instead; only they have the column.
        "part": find(m, "part", "chapter"),
        "section_label": find(m, "section", "section / अनुभाग"),
        "subject_raw": find(m, "subject"),
        "language_raw": find(m, "language"),
        "version_note": find(m, "version_note"),
        "topic": find(m, "topic"),
        "sub_theme": find(m, "sub_theme"),
        "source_exams": find(m, "source_exams", "source_exam", "exam / source"),
        "scan_note": find(m, "scan note"),
    }

    out = []
    carried = None  # last language seen, for workbooks resolved by question number
    for excel_row, row in enumerate(ws.iter_rows(min_row=hrow + 1, values_only=True),
                                    start=hrow + 1):
        q_en = cell(row, q_en_i)
        q_hi = cell(row, q_hi_i)
        question = cell(row, q_i) or combine(q_en, q_hi)
        if not question:
            continue
        if ctx["folder"] in STRIP_OPTION_E_FOLDERS:
            question = TRAILING_OPTION_E.sub("", question) or question

        # options: one column per letter, a bilingual pair, or a single blob
        if blob_en_i is not None or blob_hi_i is not None:
            en_opts = split_options_blob(cell(row, blob_en_i))
            hi_opts = split_options_blob(cell(row, blob_hi_i))
            opts = {L: combine(en_opts[L], hi_opts[L]) for L in LETTERS}
        elif any(opt_en_i[L] is not None for L in LETTERS):
            opts = {L: combine(cell(row, opt_en_i[L]), cell(row, opt_hi_i[L]))
                    for L in LETTERS}
        else:
            opts = {L: cell(row, opt_i[L]) for L in LETTERS}

        correct_raw = cell(row, ans_i)
        correct = parse_correct(correct_raw, opts)

        # why a row cannot be scored; mirrors build_data.py's skip conditions
        skip = None
        if sum(1 for v in opts.values() if v) < 2:
            skip = "fewer than 2 options"
        elif correct is None:
            skip = "no parsable answer"
        elif not opts.get(correct):
            skip = "answer points at an empty option"

        explanation = cell(row, exp_i) or combine(cell(row, exp_en_i), cell(row, exp_hi_i))
        raw = {k: (cell(row, i) or None) for k, i in meta.items()}

        subject_raw = raw["subject_raw"] or raw["part"] or raw["section_label"] or raw["topic"]
        if ctx["schema_subject_from_sheet"]:
            subject_raw = sheet_name
        if subject_raw:
            subject_name = (subject_raw if ctx["folder"] in RAW_SUBJECT_FOLDERS
                            else canon_subject(subject_raw, raw["language_raw"], ctx["folder"]))
        else:
            subject_name, carried = band_subject(ctx["file"], raw["s_no"], question, carried)

        out.append({
            **raw,
            "source_folder": ctx["folder"],
            "source_file": ctx["file"],
            "source_sheet": sheet_name,
            "source_row": excel_row,
            "schema_variant": schema,
            "exam_id": ctx["exam_id"],
            "paper": ctx["paper"],
            "stream": ctx["stream"],
            "exam_year": ctx["year"],
            "exam_session": ctx["session"],
            "subject_raw": subject_raw or None,
            "subject_id": slug(subject_name) if subject_name else None,
            "subject_name": subject_name or None,
            "language_code": language_code(raw["language_raw"]),
            "question": question,
            "question_en": q_en or None,
            "question_hi": q_hi or None,
            "option_a": opts["A"] or None,
            "option_b": opts["B"] or None,
            "option_c": opts["C"] or None,
            "option_d": opts["D"] or None,
            "correct": correct,
            "correct_raw": correct_raw or None,
            "correct_text": cell(row, text_i) or None,
            "explanation": explanation or None,
            "explanation_en": cell(row, exp_en_i) or None,
            "explanation_hi": cell(row, exp_hi_i) or None,
            "options_en_raw": cell(row, blob_en_i) or None,
            "options_hi_raw": cell(row, blob_hi_i) or None,
            "is_gradable": skip is None,
            "skip_reason": skip,
            "is_duplicate_file": ctx["file"] in DUPLICATE_FILES,
            "qkey": dedup_key(question, opts, ctx["folder"]),
        })
    return out


def process_file(path, folder, exam_id, paper, stream):
    name = os.path.basename(path)
    year, session = parse_exam(name)
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = []
    for sheet_name in wb.sheetnames:
        if sheet_name.strip().lower() in SKIP_SHEETS:
            continue
        ws = wb[sheet_name]
        _, m = find_header(ws)
        # Schema D splits one paper across per-subject sheets, so the sheet name
        # is the only place the subject is recorded.
        ctx = {
            "folder": folder, "file": name, "exam_id": exam_id, "paper": paper,
            "stream": stream, "year": year, "session": session,
            "schema_subject_from_sheet": detect_schema(m) == "D",
        }
        try:
            rows.extend(parse_sheet(ws, sheet_name, ctx))
        except Exception as e:
            print(f"    !! {name} / {sheet_name}: {e}", file=sys.stderr)
    wb.close()
    for r in rows:
        part = index_part(r) or gs_part(r)
        if part:
            r["part"] = part
        if folder == "economics":
            tidy_economics(r)
        if folder == "gs":
            tidy_gs(r)
    return rows


def main():
    # `--only <folder> [...]` rebuilds just those folders and keeps every other
    # folder's entry in the existing manifest as it is, so one new bank can be
    # added without the other source folders having to be present.
    only = None
    if "--only" in sys.argv:
        only = set(sys.argv[sys.argv.index("--only") + 1:])
        unknown = only - {f[0] for f in FOLDERS}
        if unknown or not only:
            sys.exit(f"--only needs folder names from FOLDERS; unknown: {sorted(unknown)}")

    os.makedirs(ROW_DIR, exist_ok=True)
    manifest = {"folders": [], "totals": {}}
    grand = {"rows": 0, "gradable": 0, "files": 0}
    kept = []
    if only:
        with open(os.path.join(OUT_DIR, "manifest.json"), encoding="utf-8") as fh:
            old = json.load(fh)
        kept = [f for f in old["folders"] if f["folder"] not in only]

    for folder, exam_id, paper, stream in FOLDERS:
        if only and folder not in only:
            continue
        d = os.path.join(CET_DIR, folder)
        if not os.path.isdir(d):
            print(f"skip missing folder: {folder}")
            continue
        files = sorted(f for f in os.listdir(d) if f.lower().endswith(".xlsx")
                       and not f.startswith("~$"))
        all_rows, file_stats = [], []
        for f in files:
            rows = process_file(os.path.join(d, f), folder, exam_id, paper, stream)
            all_rows.extend(rows)
            ok = sum(1 for r in rows if r["is_gradable"])
            file_stats.append({
                "file": f, "rows": len(rows), "gradable": ok,
                "schemas": sorted({r["schema_variant"] for r in rows}),
                "duplicate_of_another_file": f in DUPLICATE_FILES,
                "known_bad_ocr": f in KNOWN_BAD,
            })

        out_name = slug(folder) + ".json"
        with open(os.path.join(ROW_DIR, out_name), "w", encoding="utf-8") as fh:
            json.dump(all_rows, fh, ensure_ascii=False)

        ok = sum(1 for r in all_rows if r["is_gradable"])
        manifest["folders"].append({
            "folder": folder, "exam_id": exam_id, "paper": paper, "stream": stream,
            "file": out_name, "files": file_stats,
            "rows": len(all_rows), "gradable": ok,
            "unique_questions": len({r["qkey"] for r in all_rows}),
        })
        grand["rows"] += len(all_rows)
        grand["gradable"] += ok
        grand["files"] += len(files)
        print(f"{folder:<16} files={len(files):<3} rows={len(all_rows):<6} gradable={ok}")

    if only:
        # Keep FOLDERS order for the merged manifest.
        order = {f[0]: i for i, f in enumerate(FOLDERS)}
        manifest["folders"] = sorted(kept + manifest["folders"],
                                     key=lambda f: order.get(f["folder"], 99))
        grand = {
            "rows": sum(f["rows"] for f in manifest["folders"]),
            "gradable": sum(f["gradable"] for f in manifest["folders"]),
            "files": sum(len(f["files"]) for f in manifest["folders"]),
        }
    manifest["totals"] = grand
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)

    print(f"\nTotal: {grand['files']} files, {grand['rows']} rows, "
          f"{grand['gradable']} gradable -> {OUT_DIR}")


if __name__ == "__main__":
    main()
