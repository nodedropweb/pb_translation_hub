# 3. Translation

[Back to the overview](README.md)

## For translators: the workflow in five steps

1. **Create an account** (name your languages) and wait for approval.
2. **Pick a module.** On the start page filter by language and Drupal version: *Missing*, *Review*, *Outdated*.
3. **Get a text.** Usually a pre-translation already exists. If not: "AI translation" (your own Gemini key), "DeepL" (your own DeepL key), or write it yourself. **No key is needed to review and write.**
4. **Check and improve.** The original is on the left, the editable text on the right.
5. **Save** (goes to review) or, as a reviewer, **Approve**. After approval the next module opens.

**Who may do what:** saving works only in the languages of your own account. An approved, current translation can only be changed by reviewers and admins; missing and outdated texts can be edited by everyone assigned to the language.

![Start page: module list with filters and status per Drupal version.](../images/en/01-module-list.png)

*Start page: module list with filters and status per Drupal version.*

![The editor: English original on the left, translation on the right.](../images/en/02-editor.png)

*The editor: original on the left, translation on the right; glossary terms and spelling hints at the top, actions at the bottom.*

### What the editor takes off your hands

| Help | Effect |
|---|---|
| Original side by side | no searching in a second window |
| Visual or HTML | write without knowing HTML, fine-tune in the source |
| Locked title | module names stay English; unlocking is a deliberate step |
| Glossary highlighting | agreed terms are marked in the original |
| Spelling, grammar | LanguageTool on our own server |
| Alt texts | screenshot descriptions for screen readers |
| Ctrl+S | save |
| Ctrl+Alt+S | save and go to the next module |
| Warning on leaving | unsaved changes are not lost unnoticed |
| Earlier versions | compare and apply ([below](#earlier-versions-and-suggestions)) |

The interface is available in German and English and includes a guided tour.

## Glossary for technical terms

Drupal has many terms that should be translated the same way everywhere (*node*, *entity*, *view*, *block*). The glossary defines this **per language**. Reviewers maintain it.

| Field | Meaning |
|---|---|
| Source word | the term as it appears |
| Word forms | further forms (plural, genitive …), comma separated |
| Preferred translation | what it should be called ("keep unchanged" works by entering the English word) |
| Explanation | reasoning for people and a note for the AI |

**Where the glossary takes effect:**

1. **Gemini pre-translation:** only the terms occurring in the text at hand (whole word, at most 40) are written into the instructions as a binding block. That keeps the instructions short and cheap.
2. **Use cases:** also applied (source word and translation).
3. **Editor:** highlighting.
4. **Audit:** reports approved texts that lack the preferred translation (word stem comparison; a hint, not a verdict).

**DeepL does not receive the glossary** (DeepL's glossary interface is not used).

Current state: 10 German entries. That is little; a lot of quality is still untapped here.

## Why AI for pre-translation

**Volume.** The 12,182 modules compatible with Drupal 11 alone contain about **21 million characters** of description text, roughly **3.5 million words** per language ([calculation](04-languages.md#how-much-work-a-language-means)). No group of volunteers translates that from scratch, and the texts keep changing.

**Division of labour.** The machine delivers a draft, **a person decides**:

- No AI text is published automatically. Every AI or DeepL translation goes to review and is delivered only after approval.
- Reviewing takes less time than writing from scratch and lowers the barrier to entry: anyone with a good command of the language can contribute.
- Structure, links and code are checked by machine, so people can concentrate on language and meaning.

**To be honest:** AI texts contain errors you only find by reading. The German corpus (21,163 approved translations, one account) **cannot** mean that every text has been read thoroughly by a person. How thorough a review must be before "approved" applies should be decided by a community for each language. Delivered description data does not yet carry a "machine translated" label; we think it would make sense.

## Everyone brings their own key

There is **no shared AI key** on the server:

- Whoever translates with Gemini or DeepL stores their **own** key in their profile and bears the cost or quota.
- This applies to single translations, the queue, use cases and the AI check in the audit.
- Keys are stored encrypted in the database (AES-256-GCM) and are not sent back to the browser ([security](08-security.md#s7-to-s9-login-and-keys)).
- Without a key you can still review, write and approve.

Each person may use their own AI instructions (prompt).

## AI pre-translation, technically (`routes/ai.js`)

**Model:** `gemini-3.1-flash-lite` by default, changeable via `GEMINI_MODEL`. The key is sent in the `x-goog-api-key` header, not in the URL.

```mermaid
flowchart TD
  A["Source text from projects.data"] --> B["find matching glossary terms"]
  B --> C["wrap raw PHP code in pre,<br/>replace all code blocks with placeholders"]
  C --> D["build instructions: rules, glossary,<br/>completeness note, headings"]
  D --> E["Gemini"]
  E --> F["split answer, clean Markdown and labels,<br/>restore code blocks"]
  F --> G{"complete and<br/>links kept?"}
  G -- "no, at most 3 attempts" --> D
  G -- "yes" --> H["translate alt texts"]
  H --> I["keep old version, save as 'In review'"]
  G -- "still incomplete after 3 attempts" --> J["save nothing, report error"]
```

**The default instructions** require: output only the translation; valid HTML instead of Markdown; allowed elements only; no field labels; URLs, module and package names unchanged; summary and description separated by `---`; follow the glossary in every inflected form. They are `DEFAULT_PROMPT` in the code. A completeness note is **always** appended, also to custom instructions.

**Protection and checks** (`lib/completeness.js`):

| Check | Threshold |
|---|---|
| Code blocks | every placeholder must come back |
| Text length | from 600 characters: at least 60 % of the original |
| List items, headings, tables, images, paragraphs | at least 70 % (from 5, 4, 1, 1 and 8 in the original) |
| Links | missing targets trigger another attempt (on the third the text is saved and the audit reports them). **Foreign targets** the original never mentions also trigger another attempt and are removed if necessary |

Finally every text passes the [HTML filter](08-security.md#s14-html). This does not fully protect against source texts trying to steer the AI in substance (prompt injection), so review by people remains necessary.

### Queue

- up to 2,000 modules per job, *Missing* or *Outdated* only
- 2 parallel requests, 300 ms pause
- runs without a browser, survives restarts
- pauses on rate limits (429) or an invalid key without losing anything
- modules already in an open job of the same language are not queued twice
- pause, resume, cancel, retry failed items

### Cost

Before bulk jobs the hub estimates the cost: it lets Gemini count tokens (for large batches on 30 samples), uses the prices in `lib/aiModels.js` and adds 25 %. Unknown prices are shown as "unknown", not guessed.

### DeepL

One module per click, title unchanged, HTML mode, usage display. No glossary, no completeness check; foreign addresses are removed and the old version goes into the history.

## Earlier versions and suggestions

Below the editor is the history per module and language (`translation_suggestions`).

| Event | Entry |
|---|---|
| Save without approval | the previous version (if not there yet), then the saved text as `manual` |
| Gemini | the previous version as `manual` (if not there yet), then the new text as `ai` |
| DeepL | the previous version (if not there yet), then the new text as `deepl` |
| Approve | the previous version (if not there yet); the approved text itself is kept as soon as something overwrites it |
| API | a program can add an entry without changing the translation (the interface does not offer this) |

![Two entries with the comparison opened.](../images/en/12-suggestions.png)

*Red and struck through exists only in the suggestion, green only in the editor.*

- **Compare** shows the differences to the text in the editor (summary and description).
- **Apply** copies summary and description into the editor, the title only if unlocked. **Nothing is saved** until you save or approve.
- Name and type name the **trigger**: an older version that was kept appears as `manual` under the name of the person who overwrote it.
- **Before every overwrite** the previous version is kept (since 25 November 2026).
- Alt texts are not stored. Entries can only be deleted through the API.

History today: 18,791 entries `ai`, 3,063 `manual`, 77 `deepl`.

## Quality control: audit

![Audit dashboard.](../images/en/04-audit.png)

*Audit dashboard: coverage of the modules in the store, gaps by popularity and category.*

Rule based, for modules from Drupal 10 on. Findings are hints for people.

| Check | What it detects |
|---|---|
| `title` | title empty, spelled differently, translated, or belonging to another module; the latter is assigned by link targets and technical words, optionally with AI |
| `modules` | module names from the original are missing |
| `links` | link targets missing or changed; **new foreign addresses** |
| `glossary` | preferred translation missing |
| `complete` | text shortened, code blocks missing (also for texts in review) |
| `markup` | commands or code not marked up as code |
| `structure` | HTML elements not closed properly |

Fixes are sorted by effort (automatic, to decide, manual), run only on click and write a **backup** with undo beforehand. They change database and delivered file together.

## Use cases and categories

**Use cases** ("What can I use it for?") come in English from [agent-module-documentation](https://github.com/Drupal-AI/agent-module-documentation), are AI generated and **not proofread** there. The hub translates them as one server-wide job, checks count and order (nothing half done is stored) and marks them `ai`. Translations stored as `human` are never overwritten by AI; an editing form for them is still missing (API only).

**Category names** are translated by reviewers on the "Categories" page.

![Category names per language.](../images/en/05-categories.png)

*Category names per language.*
