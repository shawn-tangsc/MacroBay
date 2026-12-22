[English](./newsroom.md) | [中文](./newsroom.zh-CN.md) | [← Docs home](../README.md)

# The Snake's newsroom

This is **Snake · news desk**. It carries one story from "people are talking about it" to "it is out", and every
step sits on this page: who is reading the hot topics, who picked the angle, which writer is drafting, what the
Snake has in review, and which posts are waiting for you to send.

![The Snake's newsroom: the hand-off chain on the left, hot topics and candidate angles on the right, and the publishing board with post cards below](../assets/screenshots/snake-newsroom-zh.jpg)

*The screenshot shows the Chinese interface; the layout is the same in either language.*

The line under the title says what this page is: **Snake · reviews and posts / the Snake runs it, the Monkey
supplies the material, you decide what goes out**. The top right shows today's running time and six counters —
in, angles, drafts, passed, sent, skipped — next to "7 roles · 3 in flight", which says how many roles are
behind this page and how many are working right now.

## The left: how one job flows

Each node says what it is doing at this moment:

- **Monkey · reading hot topics**: a few are being read. It reads the chatter — Binance Square and the like — and
  picks what is worth a look.
- **Classify · bucket**: importance is being judged. Hot topics are sorted into circles like crypto, macro and
  US equities, and marked high or medium.
- **Snake · angles**: the view is being written. Candidate angles are laid out, each with a sentiment tag
  (bearish / neutral) and one line.
- **Writer · flash / Writer · analysis**: one is drafting, one is standing by, and you can see how far the draft has got.
- **Snake · review**: how many are in review, how many were sent back. A failed review goes back to the writer to
  fix — never just "no".
- **You**: reaching this node means **it is waiting for you to send**.

## The right: hot topics and candidate angles

- **Hot topics**: one row each with a discussion count — the more discussion, the more people care.
- **Sentiment cards**: time, tone (bearish / split / neutral), source and headline, plus circle and importance
  tags; "needs attention" is flagged on its own.
- **Angles**: the circle in the middle holds the candidate angles, each with a sentiment tag and one line,
  waiting for the Snake to pick.

## Below: the publishing board

- **Today at a glance**: sent, waiting, failed — plus drafts and pending. The failed line is a link to see which.
- **Three tabs**: to send / sent / discarded.
- **Each post card** shows the writer, the time it passed review, the headline, a body excerpt, **the word count
  against the short-post limit** (193/280, for example), the source view, and its state (passed / waiting to
  send). Expand to read the whole thing.
- **A failed card reads like this**: `send failed · Telegram channel · channel rate-limited · tried 3 times`,
  with a **resend** button. The reason is what the channel actually returned, not a catch-all "send failed".

The bottom line names where the material comes from: Binance Square, CoinDesk, Binance announcements, the Fed, OKX,
SEC and CFTC (seven news sources), plus the macro calendar and a market snapshot; the corner says which model this
job used (following the default assistant by default).

## Where a post goes

- **Publishing sends only to the chat channels you have enabled**: Telegram, Slack, Discord, QQ and Lark. Each
  enabled channel gets its own copy, and a failed delivery says why.
- **There is no publishing adapter for X or Xiaohongshu yet**, so posts cannot be sent directly to those
  platforms.

## What the Snake owns on this line

- **It produces words that can go out, not judgements or a track record.** Calls and their right/wrong records
  come from another line; this one consumes them and turns them into something a reader can read.
- **It owns only the stretch from writing to sending**: pick an angle → set the view → a writer drafts →
  review → push → record, in one line, with no hand-off to someone else in the middle.
- **The sentences come from six writers**: flash, commentary, book, deep review — the Snake picks the writer,
  sets the tone, reviews and signs off.
- **A human still reviews**: this version is "you decide what goes out", not fully automatic. If you do not
  click, nothing is sent.

The full split of roles is in [How the agents work together](./agent-team.md); how a job is handed between roles
and what a review card looks like is in [Multi-agent chat](./multi-agent-chat.md); the route to your phone is in
[Talking to the AI from your phone](./mobile-channel.md).
