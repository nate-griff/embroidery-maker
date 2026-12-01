# UI changes from the legacy app

The rebuilt Embroidery Maker keeps the legacy app's look, wording and behaviour. This file lists every place where it deliberately changes something, so you can see what moved and why. Each row says what the legacy app did, what the new app does, and the reason. Screenshots are added at the end of Stage 7.

The before and after images are in the latest CI run's `visual-diff` artifact (the `e2e` job), one folder per screen and viewport, named like `empty-1280x800`; each holds `legacy.png`, `new.png` and `diff.png`.

| Area | Before (legacy) | After | Why | Screenshots |
| ---- | --------------- | ----- | --- | ----------- |
| Autosave | Saved the design to localStorage and failed silently when the browser refused (private mode, full storage). | Saves to IndexedDB, and shows a warning bar when the browser isn't keeping the design: "This browser isn't keeping your design. Use Save to keep a copy." | A lost design is the worst surprise, so a failed save should never be silent. | No screen: not visible in a screenshot. |
| Top bar on a phone | At 680 px and narrower the top bar never wrapped, so on a 390 px phone its buttons and the name box were wider than the screen and the page scrolled sideways. (Worked out from the CSS: at 390 px the six icon buttons, "Make file" and the name box's 50 px minimum add up to about 425 px, roughly 35 px too wide, so legacy really does overflow.) | At 680 px and narrower the top bar may wrap: the name box takes what room is left and drops to its own row when the buttons need the space. On a phone that makes the top bar two rows (about 104 px instead of 56), so everything below sits about 48 px lower than in legacy; the phone screenshots show this as a tidy-up, not a bug. | Every flow has to work on a phone with no sideways scrolling. | CI artifact `visual-diff`: `empty-390x844`, `words-390x844`, `shapes-390x844` (`legacy.png`, `new.png`, `diff.png`). |
