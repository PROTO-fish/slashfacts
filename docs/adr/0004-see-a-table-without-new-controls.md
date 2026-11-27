# 0004. Seeing a whole table without new controls

**Status:** Proposed
**Date:** 2026-11-27

## Context

The app drills the 64 facts of the 2–9 tables one at a time, but nowhere shows a table
whole (7 × 2 = 14 … 7 × 9 = 63), so a child cannot look one up. Two constraints shaped the
answer:

- **No new interface.** The home screen asks one question (which tables) and offers one
  gesture (tap or slash). A new screen, tab, button or icon would break that.
- **Recall stays the point.** Seeing an answer right before recalling it measures
  short-term memory, not knowledge. A table must never show during a round.

Several options were mocked up and tried:

- **On FACTS, a tap opens a table's row.** The panel already lists the tables, so the
  list itself is the entry point.
- **On Home, a long press on a table shows its products in the other tiles.** The grid has
  eight tiles (2–9) and a table has eight facts (× 2–× 9), so each product has a tile of
  its own. Holding 7 turns tile 3 into 7 × 3 = 21, which also reads as 3 × 7: the grid shows
  that the two are one fact.
- **Holding, then gliding to another tile** to switch tables without lifting the finger.
- **Layouts for the operation and the result in a tile:** stacked, split along a diagonal,
  the result in a band rising from the bottom, the result as a corner label.
- **The result appearing 0.5–0.8 s after the operation**, to prompt a recall attempt
  before the answer shows.
- **Hints for the hidden gestures:** a chevron, a one-time animated demo on Home, a fill
  that grows while the finger holds still, and opening one FACTS table by default.

## Decision

**FACTS.** Tapping a row of the TABLES panel opens it under the row: the table's eight
facts in one column, `7 × 2 = 14` to `7 × 9 = 63`, each with a 13pt square, filled once the
fact has its tick (`mastery.ts`) and outlined before. One table is open at a time; tapping
it again closes it. On arrival, the selected table with the fewest known facts is open
(ties go to the lower table); none is open once every selected table is known. A row
inverts while pressed, like a Home tile.

**Home.** Holding a tile still shows its table across the grid: the held tile turns ink
and shows its square (7 × 7 = 49), every other tile *n* shows 7 × *n*. The operation sits
above the result, and the result is the larger of the two. On the held tile they move to
the half the finger is not on, so the thumb does not cover them. Sliding onto another tile
switches the table shown. Lifting the finger ends the preview and changes nothing: no
selection, no stats.

The home gesture is read in this order:

| What the finger does | Result |
|---|---|
| Lifts within 0.45 s without moving | Tap: toggles the table (unchanged) |
| Leaves the tap zone (14 units, as in `geometry.ts`) before 0.45 s | Slash: selects the crossed tables (unchanged) |
| Stays still for 0.45 s | Preview opens, with a haptic tick |
| Moves while the preview is open | Shows the table under the finger; never selects |
| Lifts while the preview is open | Preview closes |

From 0.15 s to 0.45 s the held tile fills with ink from the bottom; the fill is the only
hint that the gesture exists. Lifting early leaves a plain tap. VoiceOver and TalkBack get
a "Show table" action on each tile.

**Rejected.** A chevron or any permanent marker (the addition this avoids). The animated
demo (a one-off that needs remembering and distracts if repeated). The diagonal, band and
corner layouts (they read as decoration rather than as a sum). The delayed result (a pause
added to every peek, for a recall effect the rounds already provide). A preview inside a
round, or on the answer pad.

## Consequences

- Children can look a table up from the two screens they already use, without learning a
  new place or control.
- The preview lives in `TableSelect`'s gesture, which now carries a timer and a third
  state. Its rule that a selection reads `stroke.visits`, never `strokeDigits()`, is
  unchanged, but any change to the tap or slash thresholds must keep the table above
  consistent.
- The long press is still hard to discover. If testers miss it, the next step is the
  one-time demo, not a permanent marker.
- FACTS needs the selected tables, which it did not read before; they are already in the
  saved settings, so storage is unchanged.
- The preview counts nothing. If the app ever measures how often a table is looked up, that
  is new data about the child and calls for its own decision.
