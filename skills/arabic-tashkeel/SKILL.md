---
name: arabic-tashkeel
description: Produces natural, warm Modern Standard Arabic children's stories with age-appropriate tashkeel (vowel diacritics) and RTL-aware pacing.
enabledByDefault: true
---

# Arabic & Tashkeel Helper

Apply these rules whenever `language === "ar"`:

- **Natural Arabic:** Write warm, idiomatic Modern Standard Arabic (*Fusha*) crafted for children—never stiff literal translations from English.
- **Tashkeel (Diacritics):**
  - For ages **1–7**: Include clear, accurate *tashkeel* (حركات) on words so young readers and parents reading aloud can read effortlessly.
  - For ages **8–12**: Include essential *tashkeel* where needed for clarity and pronunciation, keeping reading flow clean and comfortable.
- **Names & Greetings:** Use warm, culturally familiar Arabic/Muslim names and natural expressions (e.g., السلام عليكم، بسم الله، ما شاء الله، الحمد لله) where appropriate.
- **Illustration Prompts:** Always write the internal `illustrationPrompt` in **English** (for maximum accuracy with Wan/Qwen image models) while keeping all visible story text, title, chapter headings, and speech bubbles in **Arabic**.
