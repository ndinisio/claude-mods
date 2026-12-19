---
name: gauntlet-loop
description: Replicate something shown or described in chat (a UI feature, menu, hover state, component, page, layout, widget, behaviour from another app) as closely as possible, or replicate it with a requested change, by building it, rendering it, checking it against the references, and refining in a short, cheap loop until it matches. Use whenever the user uploads screenshots or images of something and wants it recreated, says "copy/clone/replicate/recreate/make it look like this", wants a feature from another app rebuilt, or says "same as this but with X changed", even if they never say "gauntlet" or "loop". Invoked as /gauntlet-loop.
---

# Gauntlet Loop

Rebuild a reference exactly (or exactly-plus-an-edit) by running it through a gauntlet: build, render, judge against evidence, fix only what failed, repeat. The point is a close match for the fewest tokens, so every step below exists to avoid re-reading, re-describing, or re-building things that are already right.

## 1. Intake (once)

Gather what's needed, ask only for what's missing and blocks you:
- **References**: images, links, or a description. Note each one's *state* (default, hover, open menu, dark mode, mobile...).
- **Target**: stack and where the result goes (default: the current project's stack; if none, a single self-contained HTML file).
- **Edit**: any intended differences ("same but blue", "add a search box"). These are *deliberate deviations*, not misses.
- **Strictness**: pixel-close (default for visual work) or "same feel".

## 2. Write the spec (the token saver)

Look at each reference closely **once** and write a compact checklist to `gauntlet-spec.md` (in the scratchpad or workspace, not the user's repo). Each line is one observable, checkable fact with the reference state it belongs to:

```
[menu-open] panel width ~240px, radius 12px, bg #1e1e20, 1px border rgba(255,255,255,.08)
[menu-open] item height 32px, 8px left padding, 13px text, icon 16px left
[hover]     item bg rgba(255,255,255,.06), no transition longer than 150ms
[EDIT]      accent color is green instead of blue (deliberate)
```

Cover: layout and spacing, sizes, colors, type (family guess, size, weight), borders/shadows/radii, icons, copy text, states and transitions, and any behaviour (what happens on click, keyboard, scroll). Estimate numbers from the image; say "~" when unsure. Later rounds work from this spec, so the images only get reopened for items that stay stubborn.

## 3. Build

Build the whole thing in one pass from the spec. Prefer the simplest implementation that can match (plain CSS/HTML beats a library for a visual clone). Add a stable way to put it in each reference state (a query param, a data attribute, or a script that hovers/clicks) so rendering is cheap and repeatable.

## 4. Render

Screenshot each state at the **same viewport and scale as the reference** (Playwright is usually available: `chromium.launch()`, no options). Crop to the region of interest and downscale if the reference is small. Never screenshot full pages when a component is the subject.

## 5. Judge (be unbiased)

Self-review is generous by default, so make the judging mechanical:
1. **Measure before you look.** Where possible, check numbers with a script: computed styles, element boxes, and a pixel diff against the reference (`pixelmatch` or PIL `ImageChops`) to find *where* it differs. A diff image tells you which regions to inspect, which is far cheaper than eyeballing everything.
2. **Compare side by side**, reference then render, for the flagged regions and any spec lines you can't measure.
3. **List differences first, verdict second.** For every spec line write PASS / FAIL with one line of evidence ("radius 8px vs ~12px"). Never write "looks the same" without evidence. Deliberate edits are judged against the edit, not the reference.
4. **Optional blind check**: if the user asks for extra rigor and subagents exist, give a fresh agent only the reference and the render (not your spec or intent) and ask it to list every difference. It costs more, so don't do it by default.

Score = passing lines / total lines (edits count as lines).

## 6. Refine

Fix **only the failing lines**, worst visual impact first (layout and size before color before polish). Make the smallest edits (don't rewrite files that are mostly right), then re-render only the affected states and re-judge only the failing lines plus a quick regression check on the full diff.

## 7. Stop conditions

Stop when any is true:
- Score is 100%, or the remaining diff is under a few pixels of anti-aliasing noise.
- Score didn't improve over two consecutive rounds (further rounds will just burn tokens; say what's stuck and why).
- 5 rounds done (user can ask for more).

## 8. Report

Short and factual: where the result lives, final score, the 1 to 3 remaining differences (and why: font not available, ambiguous reference, etc.), and anything you assumed. Offer one next step, e.g. "send a closer shot of the hover state and I'll tighten it". Don't paste the whole spec or code back.

## Cost discipline

- Describe each reference once (the spec), not every round.
- Diff first, look second, and crop to the flagged region.
- Re-render only changed states.
- Edit in place; avoid regenerating whole files.
- Keep per-round chatter to one line: score and what you're fixing.
