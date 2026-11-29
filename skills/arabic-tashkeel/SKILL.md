---
name: arabic-tashkeel
description: Produces eloquent, natural Modern Standard Arabic children's stories and comics with strict Arabic title matching, proper Arabic punctuation, and light/zero tashkeel.
enabledByDefault: true
---

# Arabic Literary Craft & Light Tashkeel Helper

Apply these rules whenever `language === "ar"`:

- **Strict Arabic Language Lock (Including Title):** The book `title`, chapter/page headings, narration, dialogue, comic captions, and comic SFX MUST ALL be in natural Arabic. NEVER leave an English or Latin title on an Arabic book (even if the prompt idea mentions an English name or classic title—translate/adapt it into natural Arabic, e.g., «ليلى والذئب» or «جزيرة الكنز»).
- **Eloquent Living Arabic (فصحى معاصرة سَلِسة وحيّة):** Write vivid, idiomatic, read-aloud-friendly Modern Standard Arabic with lively verbs and concrete sensory imagery—never stiff word-for-word translations from English idioms.
- **Proper Arabic Dialogue & Punctuation (Arabic ONLY):** When `language === "ar"`, use Arabic guillemets `«...»` for spoken dialogue and Arabic punctuation (`،` `؟` `؛`). Never use `«...»` when writing in English—use standard English double quotes `"..."` for English books. Put each speaker's dialogue on its own line.
- **Light or Zero Tashkeel:** Do **NOT** put full *tashkeel* (حركات) on every word—over-vocalized text looks cluttered. Write clean plain Arabic and add a single diacritic **only** on a rare word that would otherwise be ambiguous.
- **Airy Paragraph Rhythm:** Break each chapter-book page into **2 to 3 short, inviting paragraphs** separated by blank lines (`\n\n`).
- **Natural Cultural Flow:** Use warm, culturally natural Arabic expressions (e.g., السلام عليكم، بسم الله، ما شاء الله، الحمد لله) only where they fit the moment organically.
- **English Art Prompts Only:** Write `bible.style`, every character's `visualAnchor`, and every page's `illustration` prompt strictly in **English**, forbidding any Arabic or English lettering inside the artwork.
