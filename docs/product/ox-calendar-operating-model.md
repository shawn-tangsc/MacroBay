# The calendar module: how the Ox works

> Reader-facing description. Implementation details, table shapes and acceptance criteria live in
> `docs-private/10-development/ox-calendar-logic-2026-12-10.md`.
> Chinese version: [ox-calendar-operating-model.zh-CN.md](ox-calendar-operating-model.zh-CN.md).

## 1. What the Ox owns

The Ox is the calendar module's **announcer, interpreter and maintainer**. Three jobs:

- **Announce**: remind that a release is coming;
- **Interpret**: write an explanation once a release lands;
- **Maintain**: fetch from institutions' public pages what the sources did not provide.

Two boundaries:

1. **Calendar release analysis is the Ox's job; the other analysis line no longer picks it up** for these
   releases (past conclusions are kept, never rewritten).
2. **Helper agents only fetch; only the Ox writes.** A helper hands back a structured result. A helper that
   "seems to have found it" never writes to the calendar itself.

## 2. When it runs

### 2.1 Announcements

| Target | Lead time |
|---|---|
| Tier-1 metric, tier-2 metric, high-importance event | **24 hours / 2 hours / 1 hour / 10 minutes** before release |
| Everything else | once, **60 minutes** before release |

- The single 60-minute slot has a **15-minute** judging window. A missed slot leaves a "this slot was
  missed" record; it is not counted as published and must not look like "never happened".
- **Date-only releases are not announced** (no clock time, no announcement point). Decision events follow
  the same slots.
- One release and one slot announce once; a manual announcement and an automatic one do not replace each other.

### 2.2 Value backfill (no figure after release)

- Economic indicators: start **10 minutes** after release; central-bank and financial events: **5 minutes**.
- If not found, retry **hourly**; stop **24 hours** after release.
- Only US tier-1/tier-2 indicators and US events. Nothing else is queued, retried or sent to a model.

### 2.3 Consensus backfill (nobody publishes expectations)

- Window: starts **24 hours before** release, stops **10 minutes after**.
- One authoritative source is enough; two sources do not have to agree.
- **Fill blanks only**: when the prediction market or a data vendor already gives an expectation, the web
  value is not used and never overwrites it.
- If a different figure turns up later, **both are shown** and marked "two sources disagree"; the reader is
  not given a single chosen number.
- Shown as "web consensus · domain".
- It **does** feed the expected-vs-actual gap (same tier as a reader's own input), but it **never** fires the
  "off expectation" notification — that only uses source-published values and the prediction market.
- For date-only events the window starts at midnight of that day and runs one hour past the next midnight:
  better to try longer than to give up before the release.

### 2.4 Time completion (source gave only a date)

- Only when the clock time is missing; a source-provided time is never re-checked.
- Starts once the event is **within 7 days**, then hourly.
- Gives up at 24 hours after starting, or once the event date has passed, whichever comes first.
- On success the row shows "web-filled · domain"; on failure it stays "session (time not published)" and
  **no time is invented**.
- **Never overwrites a time the reader entered.**

### 2.5 Official page completion

- Only metrics whose official page has not been verified yet. A metric already confirmed as "this
  institution publishes no public page" is not searched again — that is a conclusion, not a gap.
- A hit must be the institution's own page; otherwise the field stays empty and **no plausible-looking URL
  is invented**.

### 2.6 Release interpretation

- Runs after the release lands (+15 minutes for the first read, +60 minutes for the review). Announcements
  and analysis are separate decisions.
- If the app was not running: within two hours it runs late and says so; beyond two hours it records
  "did not run" with a reason and does not catch up.
- **Program code does not judge the content**: when a figure or claim does not match this run's readings,
  the model is asked once to correct it; if it still disagrees the text is **published with a note** — not
  dropped, not failed, not replaced by a canned sentence.

## 3. How helpers work

- **One task at a time**, with a global concurrency cap; each task has a retry cap (6 suggested).
- A helper has **no context**: no memory from the Ox, only what this one task needs, and read-only lookup
  tools; it cannot write to the calendar.
- Four possible results: **found / not found / institution has no public page / no means to search**.
  These are never merged — "does not exist" and "could not reach it" are different facts.
- The Ox validates four things before writing (period, measure, the figure appears in the quoted snippet,
  the URL resolves). A failed check goes back for a retry; only a pass reaches the single write path.
- Each dispatch has **60 seconds**; a timeout counts as "not found". Failures retry **hourly**, **at most 6
  attempts per task**, with **at most 2 helpers running at once**.
- Helpers are **never deleted**: after **30 days** without activity one is marked "archived", folded away and
  shown greyed out inside the group, still expandable.

## 4. How values are labelled

- Web-fetched values say "web backfill"; web-fetched expectations say "web consensus"; both carry a
  **domain**. Reader-entered values say "you entered".
- Official page priority: **page registered in the metric table > runtime fill > not yet verified**.
- A runtime fill stays in effect; a periodic manual merge folds it into the metric table, after which that
  fill is marked superseded and goes inert — the reader never sees two addresses.
- Time priority: **reader's entry > web fill > date from the source**.

## 5. How it appears in the hall

The hall has a collapsible group called "**Ox division**", expanded by default, with three layers:

1. the lead row (the Ox);
2. the Ox's actions today (announcement, interpretation, fetching);
3. helper slots (name · one-line duty · state · latest action and time).

**Everything about the Ox appears only inside this group**: no stray rows in the outer list, in the
collapsed state, or on other timeline surfaces, and rows of other signs never leak in.
No actions today → "no actions today"; no helpers → "no helpers yet".

## 6. What gets recorded

- Every announcement, every interpretation and every fetching attempt leaves a record (time, result,
  domain, duration).
- Fetch results use a closed set of outcomes, never free text.
- The hall reads those records; it does not recompute them.

## 7. Daily volume

Measured against the last 30 days of the real database (68 US tier-1/tier-2 rows: 14 tier 1, 54 tier 2):

- Announcements plus interpretations: **about 2.3 per day**;
- Model usage: **about 40k tokens per day**;
- Worst case (every retry burning): **about 330k tokens per day**, bounded by "6 attempts per task, at most
  2 at once", so failures cannot grow without limit.

> These are **estimates**: sample is real-database rows from 2026-11-10 to 2026-12-10, assuming one analysis
> per item at roughly 17k input tokens and roughly 2k tokens per announcement. Re-measure after one full week
> of running.
