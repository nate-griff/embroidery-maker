# UI changes from the legacy app

The rebuilt Embroidery Maker keeps the legacy app's look, wording and behaviour. This file lists every place where it deliberately changes something, so you can see what moved and why. Each row says what the legacy app did, what the new app does, and the reason. Screenshots are added at the end of Stage 7.

| Area | Before (legacy) | After | Why | Screenshots |
| ---- | --------------- | ----- | --- | ----------- |
| Autosave | Saved the design to localStorage and failed silently when the browser refused (private mode, full storage). | Saves to IndexedDB, and shows a warning bar when the browser isn't keeping the design: "This browser isn't keeping your design. Use Save to keep a copy." | A lost design is the worst surprise, so a failed save should never be silent. | |
