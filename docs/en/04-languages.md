# 4. Languages

[Back to the overview](README.md)

## In short

- **One language is maintained today: German** (21,163 approved translations).
- The hub **offers 87 language codes** (`server/languages.json`). It can store and deliver every one of them.
- **How well** a language works depends on the individual components (table below) and above all on people who review.

## Status per language

| Language | Translations | Approved |
|---|---|---|
| German | 21,163 | 21,163 |
| Dutch | 32 | 0 |
| French | 9 | 7 |
| Catalan, Spanish, Turkish, Ukrainian | 1 each | 0 |

## Support per component

| Component | Languages | Note |
|---|---|---|
| Storage, review, delivery | all 87 | language independent |
| Gemini pre-translation | whatever the model handles | Only **25** codes are named in the instructions with their English language name; the other 62 as a code ("to ar"). Easy to fix: derive the name automatically, as the use case job already does. |
| DeepL | whatever DeepL offers | 25 codes mapped explicitly, others upper-cased and passed on |
| Spell check (LanguageTool) | **30** of the 87 codes | according to a query of our service, including de, en, fr, es, nl, pt, it, pl, uk, ru, ca, sv, da, el, ar, fa, ja, zh |
| Search | index from 100 translations per language, otherwise English | see limits |
| Search synonyms | German only (138 seed entries) | editable per language |
| Glossary | all | content German only so far |
| Hub interface | German, English | |
| Project Store interface | English; German and French shipped | more are intended to come from localize.drupal.org; at the moment the module only loads the shipped files |

## How much work a language means

Measured on 25 November 2026: description texts (without HTML) of the modules in the store for Drupal 11. Words estimated at 6 characters per word, code samples included.

| Scope (by installs) | Characters | Words, approx. |
|---|---|---|
| Top 100 | 258,000 | 43,000 |
| Top 500 | 1.15 million | 190,000 |
| Top 1,000 | 2.06 million | 340,000 |
| Top 3,000 | 5.40 million | 900,000 |
| All 12,182 | 20.95 million | 3.5 million |

### Machine cost

With the price list in the code (Gemini 3.1 Flash-Lite, read on 7 November 2026) and the hub's estimation formula, **all** modules of one language come to roughly **15 to 20 US dollars**, the **top 1,000 to under 2 US dollars**. This is a **calculation, not a bill**: retries, longer target languages and price changes are not included. DeepL charges by character (about 27 million characters including HTML for everything).

### Human time

The machine is not the bottleneck. **Assumption** (not measured): reviewing handles about 1,000 words per hour.

| Scope | Review hours | at 10 hours a week (e.g. 5 people, 2 hours each) |
|---|---|---|
| Top 100 | about 45 | about 1 month |
| Top 500 | about 190 | about 4 to 5 months |
| Top 1,000 | about 340 | about 8 months |
| All | about 3,500 | several years |

Ongoing changes to the originals come on top.

**Conclusion:** technically many languages can be set up. As many can be looked after sensibly as there are **active reviewers**. To start, **two to five people** per language and a focus on the most popular modules are enough. A group reviewing just the top 100 already helps most sites.

## How many languages can the server carry?

**Not measured.** Indications:

- The database with one complete language is about 1 GB; that includes catalogue, translations, history and search index. Each further complete language adds some tens of megabytes of text plus history and index.
- The database buffer is set to 1 GB and would have to grow.
- AI jobs run **one after another**: several language teams wait for each other. Before several languages are active, jobs should run in parallel per language.
- The daily rebuild of the search index grows with every language.

Our assessment: a dozen maintained languages is plausible with moderate changes, **but it is not proven**. That needs measurements.

## Starting a new language

1. Check that the code is in `languages.json`.
2. Register at least two people and approve one as reviewer.
3. **Create the glossary first** (20 to 50 Drupal terms, agreed with the language team on localize.drupal.org).
4. Translate the category names.
5. Start the queue with the most popular modules (own key).
6. Review and approve; run the audit regularly.
7. Add search synonyms once the language has 100 translations.
8. Have the use cases translated.
9. On the Drupal site: add the language; the modules then fetch the texts themselves.

## Known limits for other languages

Read from the code; **not tested** with real texts except for German.

| Place | Limit | Affected |
|---|---|---|
| Completeness check | requires 60 % of the English text length; compact scripts are often below that and would be rejected | Chinese, Japanese, Korean, Thai |
| Search | FULLTEXT splits at spaces, minimum length 3 characters | languages without spaces |
| Search word stems | German ending rules apply to everything but English | all others |
| Writing direction | no right-to-left handling was found in the hub's editor | Arabic, Hebrew, Persian, Urdu |
| Cleaning the AI answer | only removes German and English field labels and preambles | all others |
| Audit | umlaut handling and stems tailored to German; messages in German only | all others |
| Store gaps | "summary missing" is hard-wired to German | all others |
| Defaults | many interfaces assume `de` if no language is given | all others |
| PB Localizer | replacement summary for German only | all others |
