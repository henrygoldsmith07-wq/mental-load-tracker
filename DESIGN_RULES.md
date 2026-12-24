# Design rules — the 10 unslop rules

Source: @gkurttech, "How to unslop your UI, part 1" (Henry, 24 Dec 2026). Every
screen in this repo follows these; a round that touches UI checks them.

1. **No colored left borders.** No coloured accent bar on the left of a card,
   row, callout or alert. Use spacing, weight, a neutral border or a plain
   background. (`le-studio.css` is a generated shared theme and is not edited
   here; its unused `.home-hero` class is the only `border-left` in the repo.)
2. **Delete extra text.** Cut words that do not help the user act or
   understand: subtitles under headings, helper sentences that repeat the
   label, "optional" hints, taglines.
3. **Never nest modals.** One layer only: inline expansion, a disclosure or a
   separate page. The app has no modal dialogs; the settings confirmation is an
   inline `role="alertdialog"` inside the disclosure.
4. **Write plain copy.** Short, concrete, human words. No marketing voice, no
   "the product", no exclamation marks.
5. **Critique it, then delete more.** After a copy pass, read the screen again
   and cut what still does not earn its place.
6. **Badges are for exceptions.** `.pill` is for an unusual state only; normal
   states (like the week label) are plain text.
7. **No layout shift.** Async screens reserve their space with the shared
   skeleton (`src/components/LoadingSkeleton.tsx`) instead of swapping a line
   of text for the full page.
8. **Make the full row clickable.** A row that opens something is one target.
   The feed rows are not links: their primary control is the 44px done circle,
   and the inline controls are separate targets.
9. **Study real apps.** The Le Studio monochrome system (Linear/Notion-like
   spacing, Inter, 44px targets, tabular numbers) is the reference; do not
   invent a new look per screen.
10. **Use one skeleton.** One loading placeholder style across the app:
    `LoadingSkeleton`, same radius and pulse, with the status text kept for
    screen readers.
