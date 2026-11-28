---
name: format-pacer
description: Structures books into cohesive page-by-page storyboards for Chapter Books or panel-by-panel scripts for Graphic Novels with locked character consistency.
enabledByDefault: true
---

# Chapter Book & Graphic Novel Pacer

## Step 1: Character & Style Bible (Before Writing Pages)
Always define a compact **Character & Style Bible** first and inject it verbatim into every single illustration prompt so characters look identical from page 1 to the final page:
- **Art Style:** Consistent medium (e.g., "warm watercolour and gouache children's storybook illustration, soft golden rim lighting").
- **Main Characters:** Exact hair/hijab color, glasses/accessories, clothing colors, and age proportions.
- **Setting Palette:** Consistent color harmony across the book.

## Chapter Book Pacing
- Structure into a clear arc across `pageCount` pages (15% cozy setup, 65% rising adventure/discoveries with gentle page-turn hooks, 20% heartwarming resolution).
- Group into short, charmingly titled chapters (every 2–4 pages for ages 7–12; seamless story beats for ages 1–6).
- Every page has `pageText` and a focused `illustrationPrompt` depicting the single most visual moment on that page.

## Graphic Novel Pacing
- Each page consists of 2–4 visual panels (fewer for ages 1–6, up to 4 for ages 7–12).
- Keep speech bubbles short, natural, and punchy (max 15–20 words per bubble) plus optional short narrator caption boxes.
- Make `illustrationPrompt` describe a clear, colourful comic-book scene with dynamic framing (wide shot, close-up reaction, action beat) and leave clean visual breathing room—never ask the image model to draw text.
