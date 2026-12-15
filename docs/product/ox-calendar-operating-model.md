# The calendar module: how the Ox works

> Reader-facing description. Implementation details, table shapes and acceptance criteria live in
> `docs-private/10-development/ox-calendar-logic-2026-12-10.md` (reviewed against the code on 2026-12-15).
> Chinese version: [ox-calendar-operating-model.zh-CN.md](ox-calendar-operating-model.zh-CN.md).

## 1. What the Ox owns

The Ox is the calendar module's **announcer, interpreter and maintainer**. Three jobs:

- **Announce**: remind that a release is coming;
- **Interpret**: write an explanation once a release lands;
- **Maintain**: fetch from institutions' public pages what the sources did not provide.

Three boundaries:

1. **Calendar release analysis is the Ox's job; the other analysis line no longer picks it up** for these
   releases (past conclusions are kept, never rewritten).
2. **Helper agents only fetch; only the Ox writes.** A helper hands back a structured result. A helper that
   "seems to have found it" never writes to the calendar itself.
3. **The interpretation text is written by the Ox's own bot in DSH** (since 2026-12-15). The product side no
   longer configures a second model to write that text; if the Ox's runtime cannot start, the failure is
   reported as it is and nothing is quietly switched to another channel.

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
- **Backfill has an overall limit: only releases dated within the last 30 days.** Older ones are not
  dispatched and not retried; the audit trail shows "too old" as its own reason. This is a **ceiling, not a
  relaxation**: the post-release queue already stops 24 hours after release, the consensus window is only
  around the release, the manual backfill only covers today, and time and official-page completion only look
  7 days ahead — all of them stay as they were.
- **Filling a value no longer pushes any notification** (since 2026-12-15): neither the phone nor the
  notification centre, and the "is this value worth pushing" judgement is not even spent — it short-circuits
  before that call. A filled value is visible in the **hall row** and in the event details.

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

- **There is exactly one trigger: the release-landing tick.** When the announcement tick reads a release
  that landed **within the last 5 minutes**, it calls for an interpretation once. There is no timer scan, no
  monthly sweep and no backfilling of old sessions. If the source value has not arrived at release time, the
  Ox waits for it inside a **45-minute window after the release**.
- **Automation only covers high tiers**: high-importance events, or tier-1/tier-2 metrics. Medium waits for
  the reader to open it; low and ungraded are never automatic.
- **One release yields one interpretation**: one per release group and release date, preferring the primary
  measure. If the primary measure truly has no value this time, the group's lowest event key is used — better
  a single component than a whole release with no interpretation.
- **Old sessions are not backfilled**: anything outside that 45-minute window is never generated
  automatically and never pushed. "Already past is already past." If the app was not running at that moment
  there is no automatic text; the reader can still generate one.
- **Readers can ask manually**: "interpret" in the event details generates one; an existing text can be
  **generated again** (it becomes a new version, the old one stays readable) through the same chain — there is
  no shortcut for the manual path.
- **No duplicated calls**: one event runs once at a time (repeated clicks do not dispatch again); the
  automatic path runs at most once per UTC day, and a failure is not retried automatically; a manual retry is
  what the reader asked for.
- **Publishing pushes one phone notification**: the title carries the event name (truncated when long), the
  body is that **whole text** (first line "event name · period"). No text, no push and no placeholder; a
  failed push does not roll back the text.
- **A failure leaves a named reason**: runtime unavailable, invoke failed, timeout, or the model's own code
  are each recorded separately; the UI words them in the existing tiers instead of pretending "not generated".
- **Program code does not judge the content**: when a figure or claim does not match this run's readings,
  the model is asked once to correct it; if it still disagrees the text is **published with a note** — not
  dropped, not failed, not replaced by a canned sentence.

## 3. How helpers work

- **Two resident helpers**: **Tiejiao** fetches evidence, **Wanjiao** verifies. Tasks are attached to them;
  no member is created per task, and one helper may hold several tasks at once — "how many it is doing" is the
  number of unsettled tasks it holds. The old per-task members created earlier are archived and folded into
  "archived · N".
- **One task at a time**, at most **2 running** overall; the third waits in line.
- A helper has **no context**: no memory from the Ox, only what this one task needs, and read-only lookup
  tools; it cannot write to the calendar.
- Four possible results: **found / not found / institution has no public page / no means to search**.
  These are never merged — "does not exist" and "could not reach it" are different facts, and "no means" is
  never recorded as "not found".
- The Ox validates four things before writing (period, measure, the figure appears in the quoted snippet,
  the URL resolves). A failed check goes back for a retry; only a pass reaches the single write path.
- Each task has its own schedule and stops at the first limit reached:

| Task | Starts | Interval | Cap | Ends |
|---|---|---|---|---|
| Value backfill | 10 min after release (5 min for events) | hourly | 6 | cap used / 24 h after release |
| Consensus backfill | 24 h before release | every 2 h for the first 12 h, then hourly | 6 + 12 | 10 min after release / cap used |
| Time completion | 7 days before the event | hourly | 6 | 24 h after enqueue / next midnight after the event / cap used |
| Official page | when "unverified" appears | every 6 h | 4 | 24 h after the event / cap used |

- Each dispatch has **60 seconds**; a timeout counts as "not found". "No means to search" is not retried and
  does not consume an attempt — that waits for a switch, not for the next hour.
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

Two details worth spelling out:

- **A filled value is written straight into its hall row** as "time · event · value", for example
  "official page · 2026-12-11 period · actual 472 · from broker-radar.com". The value is the exact string
  written into the calendar (no reformatting, no rounding); the measure uses only "actual / previous / web
  consensus"; with no value the clause is omitted, and a failed row carries only its reason code.
- **The "run analysis now" dropdown ends with four Ox test buttons**: announcement / pre-release backfill /
  post-release value or conclusion / interpretation. Each runs **the same tick that task already has** (not a
  separate "manual version"), and no window, attempt cap or 30-day limit is loosened — the button only means
  "check once now". The result is a decidable receipt: how many were dispatched (0 means "nothing to
  dispatch", not a failure), "the same task is already running" so nothing was dispatched, or a named failure
  code. It is **not an analysis run** and does not enter the analysis log.

## 6. What gets recorded

- Every announcement, every interpretation and every fetching attempt leaves a record (time, result,
  domain, duration).
- **Every real interpretation call leaves a call receipt**: the prompt that went out, which bot ran it and
  when, success or failure. Success keeps only byte counts and a digest (the text lives in the interpretation
  table); failure keeps the prompt verbatim plus its named reason, for **30 days**, so it can be replayed.
- Although backfill no longer pushes, each attempt that was stopped still leaves a row saying "push
  disabled" — "we filled it and nobody knew" no longer happens.
- Fetch results use a closed set of outcomes, never free text.
- The hall reads those records; it does not recompute them.

## 7. Daily volume

Measured against the last 30 days of the real database (68 US tier-1/tier-2 rows: 14 tier 1, 54 tier 2):

- Announcements plus interpretations: **about 2.3 per day**;
- Model usage: **about 40k tokens per day**;
- Worst case (every retry burning): **about 330k tokens per day**, bounded by "6 attempts per task, at most
  2 at once", so failures cannot grow without limit.

> These are **estimates**: sample is real-database rows from 2026-11-10 to 2026-12-10, assuming one analysis
> per item at roughly 17k input tokens and roughly 2k tokens per announcement.
> Automatic interpretation was narrowed on 12-15 to "only releases that just landed" and has **not been
> re-measured** since; re-run this after one full week.
