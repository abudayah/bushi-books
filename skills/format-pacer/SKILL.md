---
name: format-pacer
description: Structures Chapter Books and Graphic Novels across five predefined editorial layouts with 1:1 panel matching, crisp comic scripts, and strong page-turn hooks.
enabledByDefault: true
---

# Chapter Book & Graphic Novel Pacer

## Predefined Page Layouts
Choose a deliberate `layout` for every page so the book reads like a real published edition, never repeating the same layout more than twice in a row:

1. `chapter-opener` (`4:3` art above chapter heading & drop-cap prose): Use on **Page 1** and major act/chapter turns (roughly every 4–5 pages).
2. `split-left` (`3:4` tall portrait art on the left + prose column on the right): Ideal for character encounters, quiet clues, whispered warnings, and dialogue scenes.
3. `split-right` (prose column on the left + `3:4` tall portrait art on the right): Alternate with `split-left` and `top-banner` for natural visual rhythm.
4. `top-banner` (`3:2` wide panoramic scene on top + generous prose below): Ideal for voyages, arrivals, landscapes, chases, island reveals, and climactic vistas.
5. `comic-strip` (`4:3` sequential comic artwork + numbered dialogue/caption/SFX cards below): Primary layout for Graphic Novel pages.

## Chapter Book Pacing
- Build a real 3-act arc across `pageCount`: ~20% vivid hook and inciting discovery, ~60% escalating obstacles, clues, setbacks, and turning points, ~20% hero-driven climax and warm settled landing.
- Break every page's prose into **2 to 3 short, airy paragraphs** separated by `\n\n` with dialogue on its own line—never a single wall of text.
- End every page (except the last) on a **page-turn hook** that pulls the reader forward.

## Graphic Novel Pacing & Comics Script Craft
- Mix `comic-strip` pages (majority of pages) with 1–2 dramatic single-scene `top-banner` or `split-left`/`split-right` reveal pages (such as an opening panorama or climactic splash) for cinematic pacing.
- **Strict 1:1 Panel Match:** On every `comic-strip` page, write the exact requested panel count (2, 3, or 4 panels — never leave an empty panel box). The illustration prompt MUST match the exact scripted panel count:
  - 2 panels → `"2 equal side-by-side panels separated by a thin clean white gutter"` (zero extra panels).
  - 3 panels → `"3 panels (1 wide top panel over 2 equal bottom panels) separated by thin clean white gutters"` (zero 4th panel, zero empty boxes).
  - 4 panels → `"4 equal panels in a clean 2x2 grid separated by thin clean white gutters"` (zero empty boxes).
- **Dynamic Comic Metadata:** Script punchy, age-appropriate dialogue (`speaker` + `text`, max 16–18 words per bubble), crisp narrator `caption` boxes where they add momentum or setting, and occasional expressive `sfx` (e.g., `"CRACK!"`, `"WHOOSH!"`, or Arabic `"طرررق!"`, `"تششش!"`) rendered by the app UI.
- **Zero Text Inside Artwork:** Never ask the image generator to draw speech bubbles, captions, or SFX letters inside the art; the app and PDF render all bubbles, captions, and SFX cleanly below the artwork.


## A10 Scene Blueprint Contract
The single-pass planner emits one visual kind per page: generated-full, generated-spot, reuse-scene, typographic, or ambient. Generated visuals receive English-only art prompts. Reuse-scene always points backward to an earlier generated-full page. Typographic and ambient pages must not trigger image generation.
