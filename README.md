[English](./README.md) | [中文](./README.zh-CN.md)

<p align="center">
  <img src="./docs/assets/brand/mark.svg" width="56" height="56" alt="MacroBay mark">
</p>

<h1 align="center">MacroBay</h1>

<p align="center">
  <strong>Multi-agent collaboration for multiple investing verticals</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-0f766e?style=flat-square"></a>
  <a href="./docs/reference/status-and-limitations.md"><img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-d97706?style=flat-square"></a>
  <a href="https://github.com/shawn-tangsc/MacroBay/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/shawn-tangsc/MacroBay/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Platform: macOS" src="https://img.shields.io/badge/platform-macOS-111111?style=flat-square">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#whats-on-the-desk">What's on the desk</a> ·
  <a href="#why-crypto-first">Why crypto</a> ·
  <a href="#data-sources">Data sources</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="./LICENSE">License</a>
</p>

<p align="center">
  <sub>Local-first. No bundled market data, no bundled API keys, no hosted account. Not affiliated with any venue or data provider.</sub>
</p>

<p align="center">
  <img src="./docs/assets/screenshots/zodiac-hall-home-zh.gif" alt="The zodiac hall home screen: a topology of the twelve zodiac roles, with Xiaodaotong (the dispatch hub for roles and posts) at the centre and Zushiye (the outward-facing channels, X and Xiaohongshu) on the right; the Snake, the Goat, the Dragon and the rest each hold a node, and every node is marked running, busy or not enabled; bottom left is the 14-slot role board with today's 97 work records, bottom right is the live ZODIAC-BUS message stream. The screenshot shows the Chinese interface. (animated GIF, about 12 seconds)">
</p>

<p align="center">
  <sub>The zodiac hall — who holds which post, what they are on right now, and who handed what to whom.</sub>
</p>

---

MacroBay is a **multi-agent collaboration app for multiple investing verticals**. It starts with crypto,
and the same approach carries over to other investing verticals.

What you see on the desk is not one model answering — it is twenty-two roles dividing the work: **twelve market
desks** (market state, calendar, sentiment, briefing, macro, news, review, funds, news sentiment, session opens,
positioning, intraday — of which Horse · review desk and Pig · trading desk are not enabled yet), **six writers**
with one voice each, and **four unnamed helpers** called only while a job runs. Two more are not among those
twenty-two: **Xiaodaotong** dispatches inside the app, and **Zushiye** answers in your channel.

**The data dashboard is the carrier for all of it**: the rate path, Treasury yields, Rat market state, Tiger
fear and greed, Goat funds and Dog perp cockpit cards all sit on it; the calendar drawer, sentiment, the briefing
and the post desk each have their own entry or screen. At least these jobs exist today:

- **Market state**: relative strength across assets and where things stand, and it says when it cannot judge.
  (Rat · market desk)
- **Macro calendar and event broadcast**: the time and time left of each release, and what a miss means once it
  lands. (Ox · event desk)
- **Fear and greed, and option skew**: what a shift, an extreme or a skew dislocation means for a position.
  (Tiger · sentiment desk)
- **The daily briefing**: one edition a day, the day's readings and published conclusions as a three-minute page.
  (Rabbit · briefing desk)
- **Macro release reads and the rate path**: actual against forecast and prior, plus what the market prices for
  the policy path. (Dragon · macro desk)
- **News editing and posting**: pick an angle → a writer drafts in its own voice → review → you decide to send.
  (Snake · news desk)
- **Review**: the second run on the same release — only what moved and what did not. (Horse · review desk, not
  enabled yet)
- **Funds**: stablecoin and ETF net flows — money in or money out. (Goat · funds desk)
- **News sentiment and hot-topic scanning**: polarity and strength, and what is worth a deep read or a post.
  (Monkey · intel desk)
- **Session opens**: one look per open — how the stretch went, what to watch next. (Rooster · open bell)
- **Perpetual positioning and funding**: is leverage building or unwinding, and who pays. (Dog · positioning desk)
- **What a position means intraday**: what can be done with it, with no levels. (Pig · trading desk, not enabled yet)

Grouped, these are the intelligence desk, the analysis desk and the post desk — three categories, not "only three
jobs".

On the data side, more than a dozen financial data sources are integrated — exchange announcements, central-bank
and statistics-office release schedules, FRED and Treasury yields, ETF and stablecoin flows, option skew, news
RSS, among others; the raw readings land in a store on your own machine first.

The analysis is computed locally rather than restating someone else's conclusion: rate expectations, option skew,
cross-asset normalisation, funding and positioning structure are all worked out from the raw readings on your
machine, and only then handed to an AI role to read. What cannot be computed or read is reported as a gap — so
every number points back to its source record and its cutoff.

It is not your charting tool: candles, indicators and order tickets stay in the software you already use. It
does another kind of thing — it watches for the **changes that would move a call**, and it uses AI to say what the
change means: which reading moved, by how much, what it is tied to, and what would prove the call wrong. Then
it pushes a notification to the channels you enabled, with the source and the cutoff.

### Why you can trust it

- **Every number points back.** A claim carries its source record and the cutoff it was read at, so you can
  go and check it instead of taking the paragraph on faith.
- **A gap is reported as a gap.** What could not be collected is named and grouped, never filled with a
  neutral value that reads like data.
- **The data lands before the analysis.** Sources are collected into a local store, frozen into a snapshot,
  and only that snapshot is analysed — so a conclusion has a record behind it, and the numbers stay on your
  machine. However many roles there are, they all read the same draft.

## Download

**[macOS · Apple Silicon (.dmg)](https://github.com/shawn-tangsc/MacroBay/releases/latest/download/MacroBay-arm64.dmg)** ·
**[macOS · Intel (.dmg)](https://github.com/shawn-tangsc/MacroBay/releases/latest/download/MacroBay-x64.dmg)** ·
**[Windows · x64 (.exe)](https://github.com/shawn-tangsc/MacroBay/releases/latest/download/MacroBay-x64-setup.exe)** ·
[All releases](https://github.com/shawn-tangsc/MacroBay/releases)

This build is **not code-signed and not notarized**, so the first launch takes two steps:

1. **macOS** — drag the app into *Applications*, then **right-click (Control-click) the app → Open**
   and confirm **Open** in the dialog. Double-clicking is blocked by Gatekeeper. **If the menu has no
   Open item** (macOS 15 and later removed it), open **System Settings → Privacy & Security**, find
   the app near the bottom of the page and click **Open Anyway**.
2. **Windows** — run the installer. When SmartScreen says *Windows protected your PC*, click
   **More info → Run anyway**.

Every update you download repeats those same two steps, until a signed build ships. When neither
path works, the fallback is in
[Download and install](docs/getting-started/download-and-install.md).

The Intel build is `MacroBay-x64.dmg`: **built, but not yet verified on Intel hardware**. The Apple
Silicon download link above is unchanged, and `latest-mac.yml` is produced only by the arm64 job.

<div align="center">

### ⭐ If this is useful to you, a star keeps it going


</div>

> One person builds MacroBay, in the open.
> A star is the only signal I can see that someone is actually using it — and it decides whether the
> next person who needs this ever finds it.
>
> **[→ Star the repo](https://github.com/shawn-tangsc/MacroBay/stargazers)** · it takes two seconds.

Built for people whose read has to survive a follow-up question — whether that is your first cycle or your fourth.

## Who it is for

- **[Trading for a living →](./docs/product/for-professionals.md)** — one screen instead of five, and a
  conclusion that survives "how do you know?".
- **[Still learning the market →](./docs/product/for-newcomers.md)** — the same screen, except it
  explains the plumbing while you read it.

## Why crypto first

We start with crypto and move outward to more investing verticals — crypto is the hardest place to fake a market read, which makes it the right place to build one.

- **The market never closes.** Funding flips at 00:00 UTC, a listing lands at 3am, CPI prints
  mid-session. There is no closing bell that consolidates the story, so the timestamp and the source
  *are* the analysis.
- **The signal is scattered.** Exchange announcements and API changes, status incidents, stablecoin
  supply, ETF flows, funding, sentiment, macro releases — no single feed tells you what changed.
- **Revisions are quiet.** A number you read yesterday may be restated today. A tool that overwrites
  the old reading removes the only way to learn from being wrong.

So the desk is built around three habits: read the whole picture on one screen, keep the observation
time on every reading, and make the AI show its work.

## What's on the desk

The desk is the evidence layer: open any claim on the page and you land here — the same reading, its
window, its source and its cutoff.

The desk is the "don't miss the change" layer, not a trading terminal: it draws no intraday tape and
gives no levels. Once AI has turned a change into a sentence you can read, the notification goes out
through the channels you enabled — an intelligence signal fired, a story above the strength threshold,
or a calendar event before and after its release.

Notifications can go to **Telegram, Slack, Discord, QQ and Lark**; several channels can be enabled at
once, each gets its own copy, and a channel that did not receive it says why.

What the desk looks like is in [Multi-agent chat](./docs/product/multi-agent-chat.md), under "What the result looks like".

- **Funding and positioning.** BTC and ETH perpetual funding, who pays whom, and the history behind
  today's print instead of a single number.
- **Capital and flows.** Stablecoin supply and ETF net flows — the liquidity that has to be
  somewhere.
- **Risk appetite.** The Fear & Greed index read as evidence, with its observation time and bucket,
  not as a verdict.
- **Cross-asset, one scale.** DXY, gold, QQQ, US10Y, BTC and ETH normalized on a single chart.
- **A calendar that does not rewrite history.** Scheduled, observed, and later-revised values are
  separate records — FOMC, CPI, PCE and payrolls with their official release values.
- **Venue and chain events.** Binance and OKX announcements and API changes, plus Coinbase, Kraken
  and Solana status.
- **An analyst with a visible trace.** It reads the same evidence, separates facts from assumptions,
  asks a structured question when a choice changes the answer, and shows the tools it ran.

## Reading it teaches you the market

Most crypto tools assume you already know why funding matters. Here the explanation sits next to the
number: the key readings carry a plain-language note about what they mean, and every conclusion
spells out the causal chain, the conditions that would break it, and the gaps.

That is the part a newcomer usually has to assemble from ten threads and a group chat: what moved
price, through which channel, and what would prove it wrong. Read a few of those and the market stops
being a black box — you are no longer memorising indicators, you are watching cause and effect with
the receipts attached. One reading gives you a number; the next tells you the channel it works
through — after a few, you can explain the move yourself.

It is not a course, and it is not advice. It is a desk that lays out its reasoning every time you
open it.

## How a complete answer looks

Every analysis separates five things, or it is incomplete:

| Element | What it means |
| --- | --- |
| **Facts** | Observed values, each tied to a source record |
| **Assumptions** | What the interpretation takes for granted |
| **Conditions** | What would invalidate the conclusion |
| **Gaps** | What the available evidence does not answer |
| **Time boundary** | The observation time, and the `asOf` cutoff the query used |

A later revision is not folded back into an earlier answer. Reading the market at 09:00 and reading
it at 21:00 should produce two different, defensible answers — not one answer silently rewritten.

## When several agents work together

An answer on the desk is not one model talking. Twenty-two roles share the work: twelve each watch one slice of
the market (market state, calendar, sentiment, briefing, macro, news, review, funds, news sentiment, session
opens, positioning, intraday) — two of them are not enabled yet — and six writers appear only inside a single job. Other roles take your message in the channel and decide who should handle it, and a platform
layer carries the result to your phone.

What each of the twelve holds, what it covers, and what it did in real life are in the table below (the Horse
and the Pig are not enabled yet — both are reserved for **live quantitative trading** in the future; that
capability does not exist today):

| Zodiac | Desk | What it covers | Real-world background |
| --- | --- | --- | --- |
| Rat | Market desk | Watches relative strength across assets and where things stand, and says when it cannot judge | Cross-asset relative-value trader |
| Ox | [Event desk](./docs/product/ox-macro-calendar.md) | Reads each release's time on the calendar, and explains the miss once it lands | Economic data calendar editor |
| Tiger | Sentiment desk | Reads fear and greed and option skew, and explains what a shift means for a position | Crypto volatility strategist |
| Rabbit | Briefing desk | Explains the day's key readings and published conclusions, and names what is missing | Daily market briefing writer |
| Dragon | Macro desk | Judges beat or miss against forecast and prior, including rates and the policy path | Sell-side macro rates analyst |
| Snake | [News desk](./docs/product/newsroom.md) | Runs the newsroom: sets the angle, reviews, signs off; writers supply the sentences | Social-media editor at a news organisation |
| Horse | Review desk (not enabled yet) | The second run on the same release: only what moved and what did not | Proprietary trader |
| Goat | Funds desk | Tracks stablecoin and ETF net flows: money in or money out | ETF and on-chain flows analyst |
| Monkey | Intel desk | Reads the polarity and strength of the news, and picks what is worth a deep read or a post | News sentiment researcher |
| Rooster | Open bell | Looks once at each open: how the stretch went and what to watch next | Sell-side intraday strategist |
| Dog | [Positioning desk](./docs/product/dog-cockpit.md) | Reads positioning and funding: is leverage building or unwinding, and who pays | Derivatives positioning analyst |
| Pig | Trading desk (not enabled yet) | Explains what a position means and what can be done — no levels | Short-term trader |

The twelve are not written from character sketches: **each one is built around the industry standard of its
real-world job, and around what that standard says its inputs and outputs should be.** The Rat's cross-asset calls
follow the diligence-and-reasonable-basis clause of CFA Standards of Practice V(B); the Tiger's skew follows Cboe's
VIX calculation method, and where it cannot be computed the line says "no skew this period"; the Dog splits long
and short under the CFTC 17 CFR Part 18 COT convention instead of netting them; the Monkey marks a score it cannot
reproduce as "undetermined". Inputs must be traceable — every number points back to a named original source — and
comparable: actual, forecast and prior are never mixed, and neither are different sources. Outputs separate fact
from opinion, can be recomputed, and can be corrected. **The Horse and the Pig are not enabled, and their standards
are not settled yet**, so this is not a claim that all twelve already meet them; the standards above are references,
and we have not checked their text word for word.


When one job needs several of them, they open a working group of their own: a card first names who delivers what,
each leg wakes the next, and every leg writes into the record; if nobody picks a leg up in time, someone enters
the group and wakes whoever is hosting.

A request normally goes like this:

1. The role that took the job writes in its own style.
2. The platform publishes the post, then adds a signature line.
3. Done. No stream of progress messages in between.

If something breaks, you get one line saying where it stopped, not silence. Only a request you made yourself
gets that follow-up; work the system does in the background stays quiet.

One boundary matters more than the rest: **the role that writes never handles delivery or records.** It writes;
the platform delivers, and each role keeps its own work log. Each side has exactly one source of truth, so they
cannot drift apart. The platform also does not read the text back to judge it — it only checks whether there is
output and whether it arrived. "Could not read" never becomes "nothing there", and "handed off" never becomes
"sent".

See [How the agents work together](./docs/product/agent-team.md) for details.

## What it is not

- **Not a signal service.** No buy or sell calls, no return promises, no "alpha" for sale.
- **Not a charting or entry-timing tool.** No candles, no price targets, no buy/sell levels, no chip
  distribution, no order flow. It does not replace the chart you already read — it tells you what
  happened behind it.
- **Not a trading bot.** No order execution, no position management, no brokerage connection.
- **Not a hosted account.** No MacroBay server holds your data or your keys; there is nothing to sign
  up for and nothing to cancel.
- **Not a data bundle.** What is built in is the adapter, not the data: no subscription bought on your
  behalf and no credentials — you enable the sources you have access to.

## Data sources

Curated sources across crypto-native, market data, news and the macro layer, chosen because crypto is
where free and low-cost data is actually good enough: exchange announcements and API changes (Binance,
OKX), venue, chain status and release feeds (Coinbase, Kraken, Solana, GitHub releases), market data
(Binance spot and futures, CoinGecko, DeFiLlama stablecoins and TVL, ETF flows, Fear & Greed), news
(mainstream industry media and project official blogs, each enabled in settings as needed), and the
macro layer that sets the regime (FRED, SEC, CFTC, Federal
Reserve, plus the official BLS, BEA and Fed release schedules behind the calendar).

Some sources need your own account, key, or network access, and coverage varies by source. Anything
you have not enabled appears as an explicit gap — never as a neutral placeholder value.

## Quick start

Prefer a build? Grab a [release](https://github.com/shawn-tangsc/MacroBay/releases). To run from
source you need **Node.js 22+** and **pnpm 10**; to build the package yourself, use `pnpm dist:mac`
(see [Packaging](./docs/development/packaging.md)).

```bash
pnpm install
pnpm dev
```

Full walkthrough: **[Quick start](./docs/getting-started/quick-start.md)**.

1. **Settings → Model Service**: add a provider and API key, enable it, and choose the default model
   for agents.
2. **Settings → Intelligence Sources**: enable the sources you have access to and add any required
   credentials.
3. Open **Intelligence** in the sidebar: it lands on the crypto dashboard.
4. Ask the analyst: *What changed in the last macro release, and which assets does it affect?*

The answer should show what is known, what is missing, where the evidence came from, and the time
boundary it used.

## Status

MacroBay is **alpha** (`0.5.0`). See [Status and limitations](./docs/reference/status-and-limitations.md).

## Roadmap

Crypto depth comes first: more venues and derivatives coverage, ETF and flow history, on-chain
signals, and event-driven alerts. Review and replay make a decision inspectable after the fact.
The runtime stays model- and agent-replaceable so the desk can deepen without becoming a monolith.
See [ROADMAP.md](./ROADMAP.md).

## Documentation

| Start | Understand the product | Build on it |
| --- | --- | --- |
| [Quick start](./docs/getting-started/quick-start.md) | [Product overview](./docs/product/overview.md) | [Architecture](./docs/platform/architecture.md) |
| [Installation](./docs/getting-started/installation.md) | [Analysis workflow](./docs/product/analysis-workflow.md) | [Development setup](./docs/development/setup.md) |
| [First run](./docs/getting-started/first-run.md) | [Traceability](./docs/product/traceability.md) | [Adding a product](./docs/development/adding-a-product.md) |
| [Model service](./docs/getting-started/model-service.md) | [Analyst agent](./docs/product/analyst-agent.md) | [Platform and products](./docs/platform/platform-and-products.md) |
| [Status and limitations](./docs/reference/status-and-limitations.md) | — | — |

Chinese documentation: [docs/README.zh-CN.md](./docs/README.zh-CN.md)

## Data and privacy

MacroBay is a client for providers you configure. There is no MacroBay-hosted data service, no resale, and no proxy: your data stays on your machine
and credentials stay in the local secret store. You are responsible for provider terms, keys, rate
limits, and any commercial use.

[Data and third-party services](./docs/reference/data-disclaimer.md)

## Feedback

Questions about setup, data sources or proxies belong in **Q&A**:
[ask there](https://github.com/shawn-tangsc/MacroBay/discussions/new?category=q-a) rather than in an
issue. Bugs and concrete feature requests go through the issue templates.

Early feedback shapes the roadmap directly: what gets added, and what gets dropped.

## Contributing

- [Contributing guide](./CONTRIBUTING.md)
- [Security policy](./SECURITY.md)
- [Code of conduct](./CODE_OF_CONDUCT.md)

Electron 41 · React 19 · TypeScript 5.8 · pnpm 10. Local AI development notes may live in
`AGENTS.md`; that file is not part of the public repository.

## Acknowledgements

This release replaces the underlying AI engine with **DeepSeek Harness (DSH)** and brings in the **DS-Bot**
multi-agent team model (the zodiac roles, group-task hand-offs between them, and the process records).
**With special thanks to [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and [DS-Bot](https://github.com/Fei-Craft/DS-Bot)** — their foundations are what made the above possible.

## Still can't decide?

The numbers are read, both sides hold up, and you still can't pull the trigger — that happens to me with this
thing too. There is a companion divination page, the Cyber Taoist Temple (赛博道观):
[qifu.tangscsh.workers.dev](https://qifu.tangscsh.workers.dev/).
Zushiye casts on the side; it will not improve your returns, only your mood.

## License

[AGPL-3.0](./LICENSE) © 2026 MacroBay contributors
