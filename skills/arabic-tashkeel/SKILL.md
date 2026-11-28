---
name: arabic-tashkeel
description: Produces clean, natural Modern Standard Arabic children's stories with light/minimal tashkeel and airy multi-paragraph formatting.
enabledByDefault: true
---

# Arabic Story & Light Tashkeel Helper

Apply these rules whenever `language === "ar"`:

- **Natural, Warm Arabic:** Write clear, idiomatic Modern Standard Arabic (*Fusha*) that flows naturally for children—never stiff literal translations from English.
- **Light or No Tashkeel:** Do **NOT** put full *tashkeel* (حركات) on every word—over-vocalized text is cluttered and hard to read. Write clean plain Arabic and add a single diacritic **only** on a rare word that would otherwise be ambiguous.
- **Clean Paragraph Formatting:** Break each page into **2 to 3 short, airy paragraphs** separated by blank lines (`\n\n`). Put dialogue on its own short paragraph so the page is inviting and easy to read—never a single dense wall of text.
- **Names & Greetings:** Use warm, culturally familiar Arabic/Muslim names and natural expressions (e.g., السلام عليكم، بسم الله، ما شاء الله، الحمد لله) where appropriate.
- **Illustration Prompts:** Always write the internal `illustrationPrompt` in **English** (and forbid any Arabic or English text inside the artwork).
