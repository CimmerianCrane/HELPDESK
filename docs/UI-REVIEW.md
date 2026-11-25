# UI-REVIEW.md — the direction, and what is settled

**Harbour Blue (25 Nov 2026).** This file is the direction and its contrast rules — read it before
touching any screen.

## 1. The direction

The owner's design brief proposed a calmer, engineered system: one signal blue on cool steel greys,
IBM Plex Sans and Plex Mono, flat white cards with hairline borders, and **no hazard stripes**. The
restyle is app-wide — office shell, login, technician PWA, manifest and icons.

Palette (`globals.css` `@theme`):

- Harbour ink `#0F2233` — the chrome, and body text on light ground.
- Signal blue `#0B5CAD` — the one accent: primary actions, the current nav row, info.
- Steel ground `#F3F6F9`, card white `#FFFFFF`, hairline `#D6DFE8`.
- Done green `#17694A`; attention rust `#A8380A`.
- Two supporting tokens exist because the palette needs them: `signal-bright` `#8FC5F2` for text
  and focus rings on the ink chrome (`#0B5CAD` is only 2.43:1 there), and `control` `#7D90A3` for
  interactive borders (3:1 on steel; `line` is a hairline for cards and tables only).

**The idea: status is a word first and a colour second.** Lifecycle states are quiet; rust is spent
only on something late, stopped or at risk. The hazard band is replaced by a 3px signal rule across
the top of every shell. The dashboard is only the day board — today's jobs grouped by site, with the
crew and a derived travel state. P1s, SLA breaches, late visits, invoicing and the next 30 days live
on `/jobs`, `/schedules` and `/certificates`, which own that data.

Type: IBM Plex Sans for the UI and headings, IBM Plex Mono for job numbers and crane IDs. The
Cimmerian mark (`public/cimmerian-mark.png`, `public/icons/*`) stays in the shell, login and app
icons.

Contrast, measured: ink 14.93:1 on steel; muted 6.35:1; faint 4.75:1 on raised; white on signal
6.67:1; green 6.65:1 and rust 6.49:1 on white; green/blue/rust text on a 12% tint 5.38–5.56:1;
on-anchor 14.49:1 and signal-bright 8.82:1 on ink.

## 2. Do not

- Do not delete `globals.css` tokens or `ui.tsx` helpers — they are the target, not the problem. The
  one exception is `hiVisButtonClass`, retired because it became a duplicate of `buttonClass`; the
  "one primary action per screen" rule survives as a design note.
- Do not edit `tests/e2e/happy-path.spec.ts` to make a restyle fit; it is the Phase 1 regression guard.
- Do not add a UI dependency for this. Everything needed is Tailwind classes and the existing tokens.
- The five PDF templates keep their own slate palette: an issued document must re-render as issued.
