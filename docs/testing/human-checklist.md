# Human testing checklist

Things a person has to check by eye, on a real phone, or on a real embroidery machine. CI already covers the engine against Ink/Stitch, file round-trips, the end-to-end flows in Chromium and WebKit at desktop and 390 px phone sizes, offline in an emulated browser, and the bundle size. None of that is repeated here.

Work through it on the live Cloudflare site after a redeploy of the latest `main`.

**Tags:** `[Phone]` iPhone Safari or the home-screen app · `[Desktop]` a desktop browser · `[Both]` · `[Machine]` needs an embroidery machine and fabric. Everything without `[Machine]` needs only a browser.

**Reporting:** tick the box, or note the item's ID (like `C3`) with what you saw and send it in the coding channel. Items that point at an issue already have a home for the fix.

## Start here

The five that matter most, in this order:

1. **I1** Open real embroidery files from the iPhone Files picker (#80)
2. **H3** Print the placement template and measure it with a ruler (#79)
3. **A1-A3** Home-screen install and offline on the iPhone
4. **K1-K3** A real stitch-out of a name and a monogram on a machine
5. **D7** Glance at the font review grid, starting with the 43 fallback rows

## Known unfinished (don't report these)

- Pictures, Trace, Brush, Eraser, Paint bucket and Clear under show "coming later". That's Stage 9.
- Board cursors, hover highlight and some dialog styling are plain. That's polish before launch.
- Most Monograms warn that letters are too small on the Medium hoop (#73).
- An empty Monogram field still stitches "ABC", "M" or "E" (#75).

---

## A. Install, offline and autosave

- [ ] **A1 Add to Home Screen** `[Phone]`. In Safari, Share > Add to Home Screen, then open it from the icon. *Good:* the icon is the hoop (white inside), the app opens full screen with no Safari bars, and nothing is cut off under the notch or home bar.
- [ ] **A2 Offline** `[Phone]`. Open the home-screen app once online, add words, then turn on Airplane Mode, close the app fully and reopen it. *Good:* the app loads, your design is back, you can add words in Caffeine, and the estimate bar still works. A letter style you've never used before may not load offline; one you've used once online should.
- [ ] **A3 Update prompt** `[Phone]`. Leave the home-screen app open, redeploy, then reopen the app. *Good:* a pink "A new version is ready. Tap to refresh." button shows, a tap reloads, and the design survives. Note whether it covers anything you need on the bottom panel (#39 item 3: no way to dismiss it).
- [ ] **A4 Autosave** `[Both]`. Make a design, close the tab or swipe the app away, reopen. *Good:* the design is back as you left it.
- [ ] **A5 Private browsing** `[Phone]`. Open the site in a Private tab. *Good:* a warning bar says the browser isn't keeping your design and suggests Save. Check the panel row is still usable with the bar showing on a small phone (#30).

## B. First run, machine and hoops

- [ ] **B1 First-run machine picker** `[Both]`. Open in a fresh browser (or after clearing site data). *Good:* "Which machine do you sew with?" appears once. Picking Brother shows Brother's hoops and the export screen defaults to PES. Closing it without choosing doesn't ask again.
- [ ] **B2 Hoop sizes match real hoops** `[Both]`. If you have a real hoop for any machine, compare its sewing area to the app's size for it. Janome RE28 (200 × 280 mm) is the one unconfirmed size (#74; Singer's 150 × 260 mm hoop was dropped for want of a Singer source). *Good:* sizes match the hoop or the maker's page.
- [ ] **B3 Custom hoop** `[Both]`. Pick "Other / not sure", then Custom size, and type a size in inches. *Good:* the board redraws at that size, and Save then Open keeps it.
- [ ] **B4 Machine doesn't move a design** `[Both]`. With a design on the board, switch machine. *Good:* the design stays put on its hoop.

## C. Editing on the board

- [ ] **C1 Touch editing** `[Phone]`. Add words and a shape; drag, rotate and resize with the handles. *Good:* it follows your finger without lag or jumps, and nothing selects by accident while scrolling the panel.
- [ ] **C2 Pinch** `[Phone]`. Pinch on the board with something selected, then pinch on the panel or top bar. *Good:* on the board the selected object resizes; elsewhere the page zooms (PR #36).
- [ ] **C3 Undo while dragging** `[Phone]`. Start a drag with one finger and tap Undo with another. *Good:* Undo is greyed out until you let go.
- [ ] **C4 Draw my own shape, Layers, multi-select** `[Both]`. Draw a shape with the pen, reorder layers, pick several things at once and move them. *Good:* each does what the legacy app did.
- [ ] **C5 Small phone** `[Phone]`. If you can, use an iPhone SE-sized screen or zoom to match one (375 × 667). *Good:* the top bar wraps, nothing scrolls sideways, and the panel row is usable (#30).
- [ ] **C6 Desktop keyboard and mouse** `[Desktop]`. Try Ctrl/Cmd+Z and Ctrl/Cmd+Y (or Shift+Z), Delete or Backspace, Escape, arrow keys (Shift for bigger steps) and the mouse wheel over the board. *Good:* undo/redo, delete the selection, deselect, nudge and zoom, as in the legacy app, and none of them fire while typing in a box or with a dialog open.

## D. Letters and fonts

- [ ] **D1 Letter style picker** `[Both]`. Open it on some words. *Good:* the "Sews best" group is first and each style shows a picture of its own name; the legacy app's styles preview your words; each style has a Licence line, and personal-use ones carry the tag and note. A picked style shows as busy, then applies.
- [ ] **D2 Board matches the stitches** `[Both]`. Set words in a Sews best style, then open Watch it sew. Repeat with one of the legacy app's styles. *Good:* the letters on the board and the sewn letters line up in shape and size.
- [ ] **D3 Arched, outline and shadow** `[Both]`. Try each on both kinds of style. *Good:* readable, and the outline and shadow sit where you'd expect.
- [ ] **D4 Missing characters** `[Both]`. Type an emoji or an accented letter a font lacks. *Good:* a warning names the character once; nothing crashes.
- [ ] **D5 Slow legacy fonts on the phone** `[Phone]`. Type a 20-letter phrase in Abril Fatface (the slowest), then resize it. *Good:* the editor stays usable while "Working out stitches…" shows, and the estimate arrives. Note how long it takes (#56).
- [ ] **D6 Forced Satin** `[Both]`. Set the legacy app's text to Satin, including a wide or blobby letter. *Good:* wide parts come out as split satin and look sensible in Watch it sew. A dense-spot warning on some letter crotches is known (#63).
- [ ] **D7 Grade legacy fonts** `[Desktop]`. Open the SVGs in the project files folder `embroidery-maker/stage-5b-review/` (README explains the three panes). Start with fonts whose `fallbacks` column in `stats.csv` is above 0 (43 rows). Mark each font good, ok or hide and send the list. The live grading page (`review.html`) only runs in the dev server, so the SVGs are the way in from here.
- [ ] **D8 Pirata One and New Rocker at their minimum** `[Desktop]`. In their review SVGs, judge the thin strokes from the stitches, not the numbers. Their measured minimum is about 10 mm against 17-20 mm in the research. *Good:* hairlines are still there at 10 mm; if not, their minimums get raised by hand.

## E. Templates

- [ ] **E1 Walk every category** `[Both]`. On the default hoop, add one template from each of the seven categories with your own words. *Good:* each looks like the legacy app's layout with the new fonts (`docs/ui-changes-from-legacy.md` lists every font swap), letters are readable, and an empty field adds nothing.
- [ ] **E2 Monograms on Medium vs a big hoop** `[Both]`. Add each Monogram on Medium, then on the Large oval. *Good:* on big hoops the frame shrinks with the letters and doesn't look roomy. On Medium, decide whether the small-letter warnings are acceptable for v1 (#73).
- [ ] **E3 Small-words siblings** `[Both]`. Put long text in a template that uses Caffeine or Pacificlo. *Good:* small letters switch to the Tiny version and still read well.
- [ ] **E4 Test sew-out on a non-Bernina machine** `[Both]`. Pick Singer, add a test sew-out. *Good:* the note and the message ask for a hoop at least 100 × 120 mm, not a "Medium hoop" (only Bernina has one; #75), and the 4 × 4 hoop shows the message.

## F. Estimate, export and Watch it sew

- [ ] **F1 Estimate bar** `[Phone]`. Edit, then wait. *Good:* "Working out stitches…" shows at once, numbers arrive a second or two after you stop, and dragging stays smooth meanwhile.
- [ ] **F2 Export screen on a phone** `[Phone]`. Tap the estimate bar. *Good:* stats, thread list in plain colour names, fabric and stabilizer advice, all fitting the screen with no sideways scroll.
- [ ] **F3 Save each file type on the iPhone** `[Phone]`. Save EXP, PES, JEF, VP3, DST and XXX. *Good:* each lands in Files (or Downloads) with the design's name and the right extension, and opens again with Open.
- [ ] **F4 Ink/Stitch SVG round trip** `[Desktop]`. Save for Ink/Stitch and open the SVG in Ink/Stitch on your laptop. *Good:* it opens with satin columns and fills as real Ink/Stitch objects, appliqué stops are kept, and Ink/Stitch's stitch count is within a few percent of ours.
- [ ] **F5 Watch it sew** `[Both]`. Play a multi-colour design, change speed. *Good:* stitches appear in sewing order, colours change where the thread list says, and it doesn't stutter on the phone.
- [ ] **F6 Machine limits** `[Both]`. Type a stitch limit below the design's count. *Good:* a warning shows; Save still works.

## G. Dial in how it sews

- [ ] **G1 Open and return** `[Both]`. Open Tune from the Design panel and from the export screen. *Good:* Done returns to where you came from.
- [ ] **G2 Problem list and sliders** `[Both]`. Pick a problem (gaps, puckering, loops). *Good:* the suggestion makes sense to a sewer, the slider moves, the change log shows your local time, and the fabric list shows "✓ tuned".
- [ ] **G3 Settings code** `[Both]`. Copy the code, paste it back (on another device if you can). *Good:* starts `EMT2:`, restores the settings; an old `EMT1:` code is refused with a plain sentence.

## H. Printing and pictures

- [ ] **H1 Printed thread list** `[Both]`. Print from desktop and iPhone. *Good:* colours in sewing order with dots and names, appliqué steps on their own lines.
- [ ] **H2 Test setup sheet** `[Both]`. Print it. *Good:* reads "your" throughout, fits the page.
- [ ] **H3 Placement template, actual size** `[Both]`. Print on paper at 100% and measure a known dimension with a ruler. On the iPhone, note whether Safari says "Please allow pop-ups" even with pop-ups allowed (#79). *Good:* the print window opens on both, and 100 mm on screen measures 100 mm on paper.
- [ ] **H4 Save as a picture** `[Phone]`. Save a big design as PNG. *Good:* the image saves to Photos or Files and looks like the board.

## I. Opening files

- [ ] **I1 iPhone Files picker** `[Phone]`. Open > browse to a .pes, .dst, .vp3, .jef, .exp and .xxx in Files. *Good:* none are greyed out (#80).
- [ ] **I2 A real-world file** `[Both]`. Open an embroidery file you didn't make here (an Etsy design or a machine sample). *Good:* it looks right on the board, and you can move, turn, flip and recolour it and export it again. A big file drags smoothly.
- [ ] **I3 An old design from the legacy app** `[Both]`. If you have a `.json` saved from the legacy app, open it. *Good:* it loads, with plain notes about anything that changed (like a swapped letter style).

## J. Comparing against the legacy app

- [ ] **J1 Visual-diff images** `[Desktop]`. Download the `visual-diff` artifact from the latest CI run on the repo's Actions tab (run 47095944917 has one, kept until March 3, 2027). Look at the templates, letter styles, export, tune and stitch-file screens, desktop and 390 px. *Good:* each new screen sits comfortably next to the legacy app's; no clipped text or overlapping parts (#77). The phone stitch-file picture differs by 21% from the two-row top bar; that's expected.

## K. On a real machine

Spec §8 calls for testers on two machines (Bernina and Brother) to sew a name, a monogram and a picture before launch.

- [ ] **K1 A name** `[Machine]`. Sew words in Caffeine at a normal size on woven fabric with stabilizer. *Good:* the machine reads the file, the design is centred in the hoop, satin edges are smooth, no gaps or puckering, no thread breaks.
- [ ] **K2 A monogram** `[Machine]`. Sew Classic monogram from Templates. *Good:* letters and frame line up, colour stops match the thread list.
- [ ] **K3 Both machines** `[Machine]`. Repeat K1 as PES on a Brother and as EXP on a Bernina. *Good:* both read and sew the same design the same way.
- [ ] **K4 Test sew-outs and Dial-in** `[Machine]`. Sew a test sew-out on knit or towel, then use Tune for anything that went wrong and sew again. *Good:* the suggested change fixes it, and the holding line keeps knit from shifting.
- [ ] **K5 Appliqué** `[Machine]`. Sew an appliqué shape. *Good:* the machine stops after the placement line and after the tack-down, and the satin edge covers the cut fabric. On a Husqvarna Viking, Pfaff or newer Singer (.VP3), each stop shows as a new color in the same thread (#71).
- [ ] **K6 Small legacy letters** `[Machine]`. Sew Pirata One or New Rocker near 10 mm, and one of the five #50 fonts (Passion One, Sniglet, Press Start 2P, Creepster, Righteous) at its minimum. *Good:* legible, not stiff or bulletproof-dense; if not, their minimum sizes go up.
- [ ] **K7 Placement template** `[Machine]`. Use the printed placement template (H3) to place a design on a shirt. *Good:* the stitched design lands where the paper showed.
- [ ] **K8 Time and thread** `[Machine]`. Note the real sewing time and compare it to the estimate. *Good:* in the same ballpark (the estimate assumes 650 stitches a minute).

## L. Later: waits on Stage 9 (pictures)

Add items here as Stage 9 lands.

- [ ] **L1 Picture wizard on the phone** `[Phone]`. Add a photo from the camera roll and walk the wizard to the end.
- [ ] **L2 Picture quality** `[Desktop]`. Judge results from your Etsy source art, a family photo, a kid's drawing and clip art, next to your hand-made Ink/Stitch versions where they exist (spec §6.5: you're the judge).
- [ ] **L3 Brush, Eraser, Paint bucket, Clear under** `[Both]`.
- [ ] **L4 Trace into shapes and text** `[Both]`.
- [ ] **L5 Coloring page print** `[Both]`.
- [ ] **L6 Picture stitch-out** `[Machine]`. The third design in spec §8's final sew-out.

---

## Adding to this list

When a stage lands, add a section (or items under an existing one) for whatever its report says wasn't checked by eye, on a device or on a machine. Keep the format: an ID, a short name, the tags, what to do, what good looks like, and the issue number. Move items out of section L as Stage 9 delivers them.
