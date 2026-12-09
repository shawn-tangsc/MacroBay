# MacroBay UI rules (one page)

[English](./ui-rules.md) | [中文](./ui-rules.zh-CN.md)

> One page, one copy. Every other document points here; none repeats this text.

## 1. Quick reference

| Scenario | Must use | Never | Criterion |
|---|---|---|---|
| Icon-only trigger | `IconButton` (`sm` 22 / `md` 24, label required) | hand-written `<button>`; 26/28px | `iconButtonKeyGuard`, `iconGlyphVariantGuard` |
| Empty / error / disabled / permission | `StateView` (`state` + `reasonCode`) | a local empty state or error paragraph | `stateViewCallSiteGuard`, `check:state-content-ternary` |
| Multi-line explanation | `Popover` (hover/focus opens, click pins, Esc returns focus) | hand-written panel; antd `Popover` directly | `popoverCallSiteGuard`, `popoverLimitsGuard` |
| One-line hint | `Tooltip` | — | `tooltipCallSiteGuard` |
| Right-click menu | `ContextMenu` (`items: {key,labelKey,disabled?,tone?}`) | `<button role="menuitem">`, clickable `<li>` | **human review** |
| Status word | `StatusPill` (closed tone set) | hand-written pill; colour on the word | `statusPillKeyGuard` |
| Waiting region | `LoadingState` / `LoadingSpinner` | local spinner, CSS rotation, antd `Spin`, `loading…` | `loadingStandard` |
| Collapsible group header | platform `CollapsibleGroup`: **the shell owns the row and the arrow, the author owns the content** | a hand-drawn arrow, a second row click handler, any focusable element in the header | `CollapsibleGroup` header guard (at the call site) |
| Tabs | platform `Tabs`; the workspace tab strip is the **one** registered exception | a third hand-drawn tab strip | `check-tab-role` |
| Single choice | `Segmented` / `Select` (closed set) | two control types in one row | **human review** |
| On / off | antd `Switch` | hand-written `role="switch"` | **human review** |
| Drawer / modal header action | the header's `actions` slot (12px from close, one action) | stretching the title row with product CSS | **human review** (component test only) |
| Dialog width | the closed tier set (`Modal` `width`); a wide table uses `full` and scrolls inside its own wrapper | product/shell CSS writing `width` on `.ant-modal`; a pixel number at the call site | `modalWidthGuard` |
| Buttons | primary / secondary / icon / inline text / destructive — one tier per action | a hand-drawn pill, a 28px icon button, red only on hover | **human review** |
| Inline text action (a "retry / shorten the lede / show details" inside a sentence, a notice bar, or a status line) | `<Button type="text" size="small" className="text-action">` | `type="link"` (antd `colorLink` is not a token — it introduces a second interaction colour); a hand-written `<button>`; per-call-site antd default overrides (`height` / `padding` / `font-size`) | **human review**: `type="link"` may only go down (baseline 2026-11-12: **12 sites in 8 files**, to be cleared); once it reaches 0, any new one is rejected |
| Explanatory prose | the `ⓘ` beside that row's or group's title (`IconButton` + `Popover`), collapsed by default | a sentence, half-sentence, parenthetical or em-dash supplement in the body | `check:body-prose` |
| Card-level action | **on the card title row, right side**: one action (enable source / retry) whenever any source the card depends on is unconfigured or unreadable; the body only names the missing cell | a second copy of that action inside the card; two entries for one action on a screen | **human review** (criterion below) |
| Small text the reader must read (11px `--font-meta` and above) | `--text` / `--text-secondary`; hierarchy from weight or position | `--muted` on text the reader must see | **human review**: measured contrast against the surface it actually sits on ≥ **4.5:1** — measure it, never judge by eye |

**A disabled control's reason: first ask whether it is already visible (narrowed 2026-11-20; the user had the redundant sentence deleted).** Two tests:

- **A reader can tell at a glance why it cannot be pressed → write no sentence.** Visible state may carry it: the spinner on the button, the "in progress" row in the list, and the control's own `aria-busy` are the evidence. Adding "a run is in progress. Try again when it finishes." says the same thing twice.
- **Cannot be told from the interface → it must be written**, through `DisabledHint` (visible text plus `aria-describedby`): no permission, source not configured, quota exhausted.

Check: a disabled control renders **either** a reason sentence **or** visible state that carries the reason (an in-progress row, a spinner, `aria-busy`); it is a defect only when neither exists. Counterexample: the `analysisInFlight` sentence was deleted — a spinning button and an in-progress row sit right beside it.

**A card-level action lives only on the title row (2026-11-11).** If any source a card depends on is unconfigured or unreadable, the action (enable source / retry) sits on the **right of the card title row**; the body only names the missing cell and never repeats the action. **One action, one entry per screen.**
Criterion: any source unconfigured → the title row has it; everything configured → no action; count of that action on the screen = 1.
**Exception:** when **none** of the sources a card depends on is configured, the action moves into the content-area veil, centred; the title row carries no action and the card still holds exactly one entry. Criterion: with nothing configured the card has exactly one focusable element and no title-row action.

**The inline-text-action rule forbids writing the appearance yourself, not using the class (2026-11-12, UI design final).** `.text-action` (`platform/ui/styles/textAction.css`) is designed to sit on an antd `Button`: it supplies `--accent`, the underline, the `2px` focus ring and the disabled state (`--muted`, no underline). A call site adds no size or colour of its own. The three rules in `dailyBriefing.css` that override antd defaults are the counterexample.
**Register the exception:** links that are not actions (a file download `<a download>`, an external `<a href>`) stay anchors and are out of scope; if one appears, record it as "the component cannot express this" with the reason.

## 2. Type and weight

Only four weights: **400 / 500 / 600 / 650**. Everything else (620, 680, 700, 750) merges back.

| Use | Size / line height / weight | Token |
|---|---|---|
| Row title | 12 / 1.5 / 500 | `--font-body` / `--line-body` |
| Row meta (time, source, count) | 11 / 1.5 / 400 + `tabular-nums` | `--font-meta` / `--line-meta` |
| Body sentence | 12 / 1.5 / 400 | `--font-body` / `--line-body` |
| Group heading | 11.5 / 1.6 / 600 | `--font-section` / `--line-section` |
| Reading note | 11.5 / 1.6 / 400 | same |
| Page name (the screen's subject, e.g. a detail header) | 16 / 1.35 / 650 / `--text-strong` | **missing** (literal 16; the screen subject only — never a section title, never a row, **never a card header**: the config drawer's in-card title was removed, `3403c15`) |
| Card / section title | 13 / 1.4 / 650 | `--font-card-title` / `--line-card-title` |
| Settings label | 13 / 1.4 / 400 | **missing** |
| Table figure, axis | 11 / 1 / 400 or 600 + `tabular-nums` | **missing** |
| Display figure (a reading or a large number, e.g. the gauge score) | 24 / 30 / 42 / 600 + `tabular-nums` | `--font-metric-sm` / `--font-metric-md` / `--font-metric-lg` |

- A row title is one step lighter than its group heading (500 vs 600): content is lighter than structure.
- **A collapsible group's header row uses the group-heading tier**: `--font-section` / `--line-section` / 600 / `--muted-strong`. The platform `CollapsibleGroup` must use the same values, or shell and pages drift apart again.
- Card title 13 has a token now (`--font-card-title` / `--line-card-title`, added 2026-11-22): reference it, never a literal.
- **The display figure scale is its own branch** (24 / 30 / 42) and does not join the body scale: a gauge score uses `--font-metric-sm` (from 2026-11-22), never a derived value such as `body × 2`; source `docs-private/05-desktop/ui-audit/ui-component-baseline.md:23`.
- **Equivalent replacement only**: swap 12 / 11 / 11.5 for the references, visually unchanged. Raising 10 / 10.5 / 9.5 to 11 is a **visible change** — separate commit, with a before/after comparison.
- **Never substitute 10 / 10.5 / 9.5.**

### 导出图（海报）字号阶梯（自有分支，不与应用档互相引用）

日报海报是一张**固定 1080 宽的导出件**，不是界面：它不跟主题、不跟应用字号档，字号值等于版面，
所以它有自己的阶梯，声明在 `dailyBriefingShareCard.css` 的 `.mi-brief-poster` 作用域里
（`--poster-fs-8 / -8-5 / -9 / -9-5 / -10 / -10-5 / -11 / -11-5 / -12 / -13 / -14 / -15 / -17 /
-20 / -22 / -26 / -50`，共 17 档，按像素值命名）。

- **不进 `platform/ui/tokens/tokens.css`**：那张纸全是字面色值、不跟主题，进全局会在两套主题各写
  一遍，还会让应用字号表里长出 17 / 9.5 / 50 这些导出专用值。
- **17px 是用户选定的焦点行（第 2 档）**，属于导出图档，不是应用界面档；它与 9.5（窗口词）、
  12（小字）等一并在 `docs-private/05-desktop/daily-briefing-design/07-style-values.md` 登记。
- **改值等于改版面**：动任何一个值都要界面设计重签，并同笔更新登记表。
- 色值仍按纸面字面值、不变量化（与本文第 4 节的应用色 token 是两条线）。

## 3. Spacing

| Rule | Value |
|---|---|
| Allowed steps | **4 / 6 / 8 / 10 / 12 / 16** |
| List row | height 44 (one line) / 60 (two); **32 for dense streams such as logs and message feeds**, inline padding 12, title to meta 8 |
| Page outer padding | **24** (page frame only; never inline, never between blocks, and **never a card's inner padding**; the drawer body card `.config-drawer__card` keeps 16 as **an exception for that surface**, not part of the §5 card skeleton) |
| New values | a non-step value is a defect; the existing ones merge file by file, no repo-wide rewrite |
| Two-column rows (field area + trailing control) | field area **`flex: 1; min-width: 0`**, trailing control **`flex: none`** |

## 4. Colour

**Criterion:** without `min-width: 0` on the field area, a long string is squeezed into a one-character-per-line column — that is how the 403 line in `ProviderDetail` broke. Every two-column row follows the row above.

| Token | Use | Never |
|---|---|---|
| `--text` | body, labels, values | — |
| `--text-strong` | emphasis inside a reading | whole paragraphs |
| `--muted` | meta, units, instants | anything the reader must act on |
| `--muted-strong` | secondary heading | body |
| `--border` / `--border-strong` | separators, card edges | as a text colour |
| `--surface*` | backgrounds | as a text colour |
| `--scrim` | the mask behind modal and overlay layers; the same value as antd's `colorBgMask` | a surface or panel colour; a second rgba; owning `z-index` |
| `--accent` | the single interaction colour | **warnings, errors, "important"** |
| `--danger` | destructive and failure text; non-text danger marks (frame, dot) | decoration, emphasis |
| `--warning` | caution that is not a failure | errors |
| `--caution` | stale / degraded (first meaning), and the **expected value** in the clock ring's category popover (second meaning, registered 2026-11-24) | a general "important"; being the only carrier of "this is an expectation" | **human review**: strip the colour and the sentence still says `预期` / `expected`; both themes ≥ 4.5:1 against the popover surface |
| `--success` | confirmed / healthy | "no data" |
| `--info` | **Direction**: "below expectation" border/ink; on the light theme it outlines rather than fills | Any good/bad verdict — a high CPI is not "good" |
| `--info-mark` | **Non-text** informational marks in any module (today: the month cell's top-edge options-expiry line) | a text colour; a filled background behind text; `--info`'s direction meaning |
| `--mi-dashboard-*` | dashboard semantic colours | borrowing across modules |

**Small text that must be read never uses `--muted` (2026-11-21; the clock plaque measured 3.82:1).** `--muted` is for meta the reader may skip. A number or word the reader must catch keeps `--text` or `--text-secondary`, and hierarchy comes from weight or position rather than from dimming it. Criterion: the contrast between the small text and **the surface it actually sits on** (plaque fill, card fill) is ≥ 4.5:1, computed from the real values of that surface — measuring, not eyeballing. Counterexample: the clock plaque's "4 days away" sat on `#293958` in `--muted`, **3.82:1**; raising it to `--text` 650 gives **9.50:1**, with the value stepping back to `--text-secondary` 500 at **6.29:1**.

**A non-text danger mark is a graphic, and the cell fill decides whether it is legible (2026-11-26).** The month cell's danger mark sits on two fills: the plain cell (`--surface`) and the selected-today cell (`--accent` 12% over `--surface`) — the default when today has an event, not an edge case. The old dark `--danger` `#d9393e` measured **3.94:1** and **2.87:1**, so the mark missed the **3:1** graphic floor on the default cell. Dark `--danger` is therefore `#e04a4f`: **4.50:1** on `--surface`, **3.28:1** on the selected-today fill. Rule: every non-text danger mark measures ≥ **3:1** against the fill it actually sits on; if it misses, change the token or the fill — never tint that one cell, and never register a default state as an exception. `--danger` stays a foreground/graphic colour: as body text it is still on the `check:danger-color` baseline (4.50:1 only on `--surface`; 4.24 on `--surface-strong`, 3.71 on `--surface-soft`), and it is never a filled background carrying 11–12px text (white on it is 3.99:1).

**A mask has one value (2026-11-26): `rgb(0 0 0 / 45%)`, the same in both themes, shared with antd's `colorBgMask` and any hand-drawn scrim.** It blocks interaction and pushes the background back; it does **not** exist to make the text behind it unreadable — at 45% the residual contrast of body text behind it is **5.10:1 (dark) / 5.39:1 (light)**, still readable, and that is accepted. Darkening it to buy illegibility changes the mask of every dialog in the app — a design-system-level visible change that needs its own decision, not a side effect of giving two hand-drawn layers a colour source. Two criteria: (1) on the light theme the panel (`--surface`) against the masked backdrop stays ≥ **3:1** (**3.36:1** at 45%; dark is **1.13:1** and separation there is carried by `--border` and the shadow, not by the mask); (2) both `tokens.css` theme blocks carry the same value and it is the same rgba as `WINDOW_ANTD_COLOR_TOKENS.colorBgMask` — change one side and the ratchet goes red. The single source is the `--scrim` token (`bd64fced0`), with three consumers today: the calendar modal drawer's fallback mask and the two hand-drawn scrims. `check:hex-color` now fails on any hand-written alpha-black `background` / `background-color` at zero hits, so a fourth value cannot appear unnoticed. The mask **does not own z-index**: the layer root (`--layer-*` / `--mi-layer-*`) owns it, and the mask and the panel stack inside that root in document order; when they cannot share a root, use `calc(<that layer's token> − 1)` — never a bare number.

**The blue mark is a third position channel, not `--info` (2026-11-26).** In the month grid, options expiry stops sharing the bottom orange bar with indicator releases and gets its own **top-edge blue line**. Position carries the channel (top / bottom / four edges) and colour only reinforces it, so two marks can coexist on one cell. New token `--info-mark`: dark `#4c8dff`, light `#2a6fd6`. Criterion: against the plain cell (`--surface`) **5.61:1 / 4.84:1**, the hover cell (`--accent` 6% over `--surface`) **4.87:1 / 4.48:1**, and the selected-today cell (`--accent` 12% over `--surface`) **4.09:1 / 4.13:1** — all above the **3:1** graphic floor, with a ratchet in `tokens.test.ts` that fails when either value is moved toward the fill (dark toward dark, light toward light). It is not `--info`: `--info` means *direction* ("below expectation") as border or ink, while `--info-mark` is a non-text marker only — never draw a marker with `--info`, and never use `--info-mark` for text or as a filled background behind text.

**`--caution` carries two meanings; the second one is registered (2026-11-24).** First meaning: "stale or degraded — look at this". Second: the **expected value** in the clock ring's category popover, where the chart already marks the same expectation in the same orange, so the two agree inside that card. Three conditions stop it from drifting into a third meaning: (1) **colour is reinforcement, never the label** — the sentence itself says `预期` / `expected` (`{name} 预期 {value} · {when}`), so a greyscale screenshot, a colour-blind reader and a screen reader all still get it; (2) it never stands in for `--danger` or `--warning` on a failure; (3) contrast is measured per theme against the popover's own surface (`colorBgElevated`) — **5.64:1 dark, 4.59:1 light** — with a ratchet in `tokens.test.ts` that fails when `--caution` is lightened. Do not "fix" it to a deeper orange: the chart's expectation marker is the same token, and a second orange would break that pairing.

Three gates, each with one hole:

| Gate | Catches | Does not catch |
|---|---|---|
| `check:hex-color` | hard-coded hex, and a mask hand-written as a semi-transparent black `background` / `background-color` (both the `rgb(0 0 0 / a)` and `rgba(0, 0, 0, a)` spellings; the same literal inside `box-shadow` is a shadow, not a mask) | **the wrong colour for the meaning** (accent as a warning), or a mask that is not black at all |
| `check:undefined-token` | an undefined `var(--x)` | a defined token used in the wrong place |
| `check:danger-color` | new `color: var(--danger)` beyond the baseline | `background` / `border-color` danger, or another red used instead |

So **wrong-colour-for-meaning and non-foreground danger have no gate**; keep both on the review checklist. A hand-written black mask is no longer one of the holes: it is gated at zero hits with no baseline, so a second mask value is a red build rather than a review note.

## 5. Card skeleton

**A card has one skeleton: a single header row plus body blocks.** Inner padding, header, table header and data rows each have exactly one value; a card never picks its own (audit 2026-12-09: four cards on one screen had card names at 14px / 13 / 12 / undefined, inner padding 0 / 14+16 / none / 16, row heights 26 / 44 / 34 — that is why nothing lines up horizontally).

| Part | Value | Constraint |
|---|---|---|
| **Inner padding** | **12** on all four sides | Express it once, in `padding`; **never use `margin` to create inner padding** (it pushes the header-to-body gap outside the card box and breaks alignment with the neighbouring card); the **card boundary** comes from the parent: zero row spacing, one 1px line, and 12 on each side of it from the two cards' own padding (content to content 25). A card sets no `margin` and draws no boundary line — see "Card boundary and in-card lines" below |
| **Header** | one row, height **22** | Fixed order: mark **22** → status light (12px glass ball, 14 box) → card name → ⓘ **22** → trailing action. 22 is a row height, not a content height: the mark, the ⓘ and `IconButton sm` are all 22, so one row holds them (a 12 ball with 5 above and below also fits) |
| **Card name** | 13 / 1.4 / **650** `--font-card-title` / `--text-strong` | Token only; **6 on each side of the status light** (header `gap: 4` + 2 on each side of the light); ⓘ follows the name at **4** |
| **Trailing action** | at most **one** per card, `margin-left: auto` | Text action 11 / 1.5 / 400 `--muted`; icon action only `IconButton sm 22` |
| **Header → body** | **8** | Provided by the card's own `gap: 8` (`display: flex; flex-direction: column`); the header sets no `margin` |
| **Blocks inside a card** | **12** | 12 between two blocks; rows inside a block add no second layer of margin |
| **Table header** | 11 / **1.5** / 400 `--muted` | Numeric column headers add `tabular-nums`; **8** between the header and the first row |
| **Data row** | **32** | Reuse the dense-row step from §3: express it as `min-height: 32` with vertical centring, **do not add top/bottom `padding` to reach it** (12/1.5 is 18; 18 + 4 + 4 is 26, which is not 32); a row carrying two lines (value + meta) uses **44** (the §3 one-line list row) and also adds no vertical padding |
| **Columns** | name column left-aligned; numeric columns right-aligned | The same column must share **one right edge** across cards: fixed column template / `justify-content`, never spaces or padding; long names truncate inside the name column (`min-width: 0` + ellipsis) and **never push the numeric columns** |

**The status light never goes inside the `h2` (user, 2026-12-09).** The visual order is "mark → light → name", but the **DOM order must be "mark → name (h2) → light"**: the light is written after the h2 and ordered into position 2 with `order`, so a screen reader reads "card name → state word" and never "normal · open interest". How to land it: the header container carries `data-card-head` (it must be flex), the mark carries `data-card-head-mark` (on the `CardZodiacMark` root, so all five cards get it at once), and the light is wrapped in `data-card-head-light`; the three order rules live in `cardZodiacMark.css`. The light **may not** go inside the h2, and adding an `aria-label` to the h2 to paper over it is equally forbidden.

**Light form (final, 2026-12-09, `46f106124`): a 12px glass ball.**

- **Size**: core **12px**, box **14**; a 12 ball with 5 above and below still fits the 22 row. **The 8px version is withdrawn and must not be quoted again.**
- **The gradient radius must be written explicitly**: `radial-gradient(circle 6px at 34% 28%, …)`. CSS `radial-gradient(circle at …)` measures the radius to the **corner of the bounding box**, so on a 12px ball the "82% body" stop lands at 9.6px and the whole ball only ever shows the white core and the bright stop — that is the root cause of the dull "green pancake" seen on screen on 2026-12-09. Write `circle 6px` so all seven stops land on the sphere.
- **Seven stops**: white core 0–14%, bright 45%, mid 65%, body 82%, edge 96%, deep 100%, centre at 34% / 28%. The body mixes only **10%** theme ink (24% goes grey) and sits just a step brighter than the tone token; the light theme darkens the seven stops to 72%.
- **Four things must be visible at once**: the bright core, the specular highlight at upper left (about 4×3px, white 90%), the **1px opaque glass rim**, and the small reflection dot; plus a translucent patch at the bottom. One missing under 8× magnification fails the check — scaling the 184px reference down to 12px leaves a 1.2px core and a 0.13px rim, which is nothing, so the ball is **re-laid-out for 12px, never scaled proportionally**.
- **Outer glow stops inside 14px**: `::before` with `inset: -40%` and radial stops 40/20/7/2%; shadows `0 0 6px 1px` 55% + `0 0 14px 4px` 30%. Grey-level deltas from the ball surface at +2 / +6 / +10 / +14px are **44 / 13 / 5 / 1**. **A large halo is forbidden**: the earlier 20–30px `box-shadow` spread was rejected by the user on 2026-12-09.
- **Criteria**: inside the dark ball ≥ **4.5:1** (worst is red at **4.54**, others 5.9–7.3); on the light theme **body and edge** ≥ 4.5 (4.6–5.7). **Known limitation**: on a light card the white core and specular highlight only reach 1.0–2.6:1 — white on white is the physical ceiling, the reference ball itself sits on a dark stage, and the light card is carried by the body and the dark glass rim. **Not to be adjusted again for this.**
- **Red ripple**: only for `tone="bad"` (every source of that card unreachable) — the ring grows from the 12px core to about **28px**, starting opacity **.6**, looping forever; green / amber / grey **never** play it; under `prefers-reduced-motion: reduce` it does not play and only the static glow remains. The ripple may only be driven by a real signal, **never decoration or loading**.

**The card's light reports whether its sources are reachable, not how fresh the reading is (user, 2026-12-09).**

| Tone | Meaning | Rule |
|---|---|---|
| Red `bad` | **every** data source this card depends on is unreachable | all of them unreachable; one reachable is not red |
| Amber `warn` | some sources unreachable, or some cells not connected → degraded; **stale data is amber too** (source reachable, numbers old, so the cell cannot be read as current) | at least one unreachable / unconnected / stale, and not all unreachable |
| Green `ok` | every source reachable and the data is new | all reachable, nothing stale |
| Grey `muted` | every source for the card is not connected / not enabled | all unconnected or disabled |

Two criteria: (1) each card derives its tone from **its own sources**, and **"this read failed" must not stand in for "the source is unreachable"**; (2) one rule lives in **one pure function**, cards never judge on their own.

| Card | Sources it counts |
|---|---|
| Rat · market state | the four quote assets (index, BTC, ETH, DXY, gold) + the macro snapshot |
| Tiger · fear & greed | fear & greed + options skew |
| Goat · funding | stablecoins + BTC/ETH ETF |
| Dog · cockpit | open interest, funding rate, ratio, liquidations |
| Dog · positioning & funding | open interest, funding, ratio, footprint |

**Known conflicts (audit 2026-12-09, fixes dispatched separately)**: the rat card's `crossAssetStatusLightTone`, the goat card's `capitalCardStatusTone` and the cockpit `CockpitCardSlot` all go red on any single failed source, which does not match "all unreachable"; the tiger card's tiers match; the positioning card has no light yet.

**Only the steps 4 / 6 / 8 / 10 / 12 / 16**; any spacing, padding or row height in a card skeleton that is not one of them is a defect. Row heights are the exception: **22** comes from `IconButton sm` in §1 (22, the same step as the mark), **32 / 44** from the dense-row and list-row steps in §3 — three numbers with a source, none of them new.

**Card boundary and in-card lines (2026-12-09, settled after the architect's review).** Lines are two semantic layers; **never write a rule as "at most N lines per card"** — the positioning card has three blocks, the rat card has a table-header line, the goat card has a `thead` line, so a count rule is violated by a normal card before it starts.

- **Card boundary line**: drawn only by the page container, **1px, full width** (both ends reach the board container's edges). Colour only `--mi-dashboard-line` (the portal palette in `.mi-sample-surface`, one value per theme); **the rat card's alias `--mi-cross-asset-line` is banned here** — in the dark theme it is not the same value as `--mi-dashboard-line`, so one screen would show two line colours (**registered as pending removal**: the alias is `var(--border)` and the rat card's in-card table-header line still uses it; retiring it means editing the rat card's files and deleting the definition, which belongs to that line's next touch of that card — it must not ride along in a rules commit, and nobody may treat it as a legitimate second line colour). Exactly one way to land the boundary: **zero row spacing, the line is the next block's `border-top`, and the 12 on each side comes from the two cards' own padding** (previous card's content → line 12, line → next card's content 12).
- **A card may not set `border-top` / `border-bottom` / `border-block`, may not set `margin`, and may not draw a short line with `::before`. This is a file-level rule: a line may only be declared inside the container's rule.** The container applying the line to a card root is allowed — the card root is a "block"; conversely, when a card has no row container of its own today (the rat card), `> * + *` puts the line on `.mi-cross-asset` itself, and that does not violate the rule as written. The line above the first card belongs to the container, not to a card.
- **In-card block line**: not drawn by default; allowed **once, 1px `--mi-dashboard-line`**, only when the three checks below hold, both ends on the content-area verticals (card edge +12 / −12), 12 above and below. The checks are mechanical, not a judgement call about "changing class": ① both sides must be **direct blocks of the card root** (not inside a chart — grid lines and axes inside a chart use the chart tokens); ② one side is a **summary block with no axis and no table header**, the other is a **chart or table with an axis or a header**; ③ both sides have an axis or a header → violation. **Never between charts of the same kind** (the positioning card's main chart / ratio / footprint: zero lines). A table header's bottom edge belongs to the table-header row above, not to this rule. **No line between header and body**: 8 of space plus a 13/650 name already separates them; five cards would otherwise carry ten lines and the line would become background texture.
- **Cost**: this takes the gap between cards from today's **37–38** (a single-line pair is 12+12+1+12 = 37; a pair with the card's own line doubled up is 12+1+12+1+12 = 38) to **25** (content to content) — the whole page gets one step tighter. The other route, if it must not get tighter, is "no line, pure whitespace"; the two may not be mixed.
- **Migration order**: each card drops its own line first (each line edits its own files), the container switches its `margin-top: 12` to `border-top` last. **Never the other way** — reversed, a 12px window shows a doubled 2px line.

**Criterion (human review, three checks on one screenshot)**: ① two cards in the same row have **header y within 1px**, and both names start at "card edge + 12"; ② their **first data row y within 1px**; ③ numeric columns **coincide column by column** (no 1px drift). Any of the three failing means the skeleton was not applied — "each card holds different content" is not an explanation.

**A card title is never a button.** The only entry a card carries is the trailing one (icon `IconButton sm 22`; a text action counts as the same one entry); **a clickable card, a clickable row, or a clickable title is not allowed**, and wrapping the title in `role="button"` is banned for the same reason — the title names the block, it is not an action. Known counterexample: the zero-CSS empty `<button>` `.mi-cockpit-card__ratio-entry` in `CockpitCard.tsx`, already handed to that line.

**Existing implementations merge toward this, no page-wide rewrite**: off-by-one-step values (card name 12→13, inner padding 14→12, row height 26/34→32) are fixed card by card; turning a `padding-block` + `margin-block` mix into a single `padding` is a structural change and lands as its own commit.

## 6. Never do

- Hand-write `<button>` instead of `IconButton`.
- Use a non-tier weight (620 / 680 / 700 / 750).
- Hard-code a px font size instead of the size tier.
- Hand-write `role="switch"`.
- Hand-draw `role="tab"` (except the registered workspace tab strip — **the only exception today**, registered in `scripts/check-tab-role.mts`; `ModelServiceModelDrawer` is not a second one: its `role="switch"` debt was removed with the source, and tabs were never its business).
- Hand-format `YYYY/M/D`.
- Print the same fact twice on one row.
- Put explanatory prose in the body — scope notes, implementation detail, reassurance ("only affects…", "will not affect…").
- Offer **Retry on an unrecoverable failure** (an official source returning 403, data written by another version) — a retry that must fail is a fake control. Say "unavailable", give the reason, and say nobody knows when it will recover.

## 7. Animation

**Rotation belongs to loading, with no exception.** Only `loadingState.css` may rotate (a spinner means "in progress").

**The clock card's named exception was withdrawn on 2026-12-09**: its flow light rotated forever at 8s per turn and kept the GPU busy (the user reported the whole page stuttering). It now plays **once and rests at 180deg** (bright end down; resting at 0deg leaves the transparent end down, which reads as broken); under reduced motion the terminal value is written directly as `transform: rotate(180deg)` and the light stays visible. **`display: none` is forbidden** — on 2026-11-15 it was hidden without telling anyone, the user read it as broken, and it cost two hours.

Decorative motion in general: **play once when something changes, then stop, and rest somewhere meaningful**; nothing may keep turning while the screen is idle, and "in progress" is expressed only by the loading state.

**Check:** `loadingStandard` reads the rule as "any `rotate` animation outside this one named exception fails". Add a rotation anywhere else and the guard must fail; delete this exception and the clock card's sweep test must fail.

**Tell the user about visual changes.** Before stopping, hiding or replacing anything the user can see, say in the group which element, what it becomes, and why. A silent visual change is the same class of problem as silently deleting a feature: the user thinks it broke and nobody knows why.
