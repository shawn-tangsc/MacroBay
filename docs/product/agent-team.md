[English](./agent-team.md) | [中文](./agent-team.zh-CN.md) | [← Docs index](../README.md)

# How the agents work together

A MacroBay answer is not one model working alone. Twenty-two roles share the job — twelve market roles plus six
writers, with a few unnamed helpers — and a platform layer connects them. This page describes what a reader sees and the
boundaries that keep the pieces from drifting apart; implementation details stay in the development docs.

## Who does what

| Role | Responsibility |
| --- | --- |
| Channel responder | Takes your message in the channel, decides whether to answer itself or hand the job to a role |
| Twelve market roles | One each for market state, calendar, sentiment, briefing, macro, news, review, funds, news sentiment, session opens, positioning, intraday |
| Six writers | Each appears inside one job with one way of writing; a few unnamed helpers sit behind some roles and never appear in front of a reader |
| The layer that passes messages | Hands a question to a role and carries a block of text back to the conversation; never judges what the text says |
| Routines | For example the post desk: ask for the draft → publish it → ask for the reasoning → write the record |

## The twelve market roles

Each cell gives three things: **zodiac · desk**, the slice it watches, and what it does in real life.

Each role watches one slice; the badges in the hall are these twelve. **Horse and Pig are not enabled yet** — the Horse is a read-only position review desk (it reads your own Binance and OKX accounts, never trades), and the Pig is reserved for live quantitative trading in the future, a capability that does not exist today:
they still appear in the table, but produce no records and no automatic conclusions.

| | | |
| --- | --- | --- | --- |
| <img src="../assets/agents/rat.png" alt="Rat badge" width="64"><br>**Rat · Market desk**<br>Relative strength across assets<br>In real life: Cross-asset relative-value trader | <img src="../assets/agents/ox.png" alt="Ox badge" width="64"><br>**Ox · Event desk**<br>Release times, and what a miss means ([the screen it watches](./ox-macro-calendar.md))<br>In real life: Economic data calendar editor | <img src="../assets/agents/tiger.png" alt="Tiger badge" width="64"><br>**Tiger · Sentiment desk**<br>Fear & Greed and option skew<br>In real life: Crypto volatility strategist | <img src="../assets/agents/rabbit.png" alt="Rabbit badge" width="64"><br>**Rabbit · Briefing desk**<br>Today's six readings and what is missing<br>In real life: Daily market briefing writer |
| <img src="../assets/agents/dragon.png" alt="Dragon badge" width="64"><br>**Dragon · Macro desk**<br>Actual against forecast and prior<br>In real life: Sell-side macro rates analyst | <img src="../assets/agents/snake.png" alt="Snake badge" width="64"><br>**Snake · News desk**<br>Sets the angle, reviews, signs off ([the screen it runs](./newsroom.md))<br>In real life: Social-media editor at a news organisation | <img src="../assets/agents/horse.png" alt="Horse badge" width="64"><br>**Horse · Position review desk**<br>Read-only own Binance and OKX accounts: positions, closed trades and a single-trade review (not enabled)<br>In real life: Proprietary trader | <img src="../assets/agents/goat.png" alt="Goat badge" width="64"><br>**Goat · Funds desk**<br>Stablecoins and ETF flows in or out<br>In real life: ETF and on-chain flows analyst |
| <img src="../assets/agents/monkey.png" alt="Monkey badge" width="64"><br>**Monkey · Intel desk**<br>Polarity and strength; worth a deep read<br>In real life: News sentiment researcher | <img src="../assets/agents/rooster.png" alt="Rooster badge" width="64"><br>**Rooster · Open bell**<br>Three opens a day, no waiting for signals<br>In real life: Sell-side intraday strategist | <img src="../assets/agents/dog.png" alt="Dog badge" width="64"><br>**Dog · Positioning desk**<br>Leverage building or unwinding ([the screen it watches](./dog-cockpit.md))<br>In real life: Derivatives positioning analyst | <img src="../assets/agents/pig.png" alt="Pig badge" width="64"><br>**Pig · Trading desk**<br>Quant trading strategies, backtesting and Polymarket arbitrage (not enabled)<br>In real life: Quant trader |

## Six writers

Beyond the twelve, six writers work the posting path, each with one way of writing, and their names are the
ones on the signature line.

| Role | Responsibility |
| --- | --- |
| **Bailin · Angles** | Offers three candidate angles, one line each with its basis; writes no body, picks nothing for the editor |
| **Qinglin · Flash** | One or two facts plus one judgement, numbers with sources; no setup, no mechanism |
| **Molin · Commentary** | Speaks from the reader's seat: what this costs now and how little time there is |
| **Jinlin · Book** | Numbers first, judgement before reason, costs worked out; never invents a position |
| **Yinlin · Deep review** | Three parts — why, how it reaches money, what would prove me wrong — ending in a checkable condition |
| **Canglin · Material** | Produces a material sheet only: stored conclusions, plus originals and links when needed; names what is missing |

Two more helpers sit behind the Ox and the Monkey — one for evidence and checks, one for fetching and
distilling. They take no slot in the hall, never appear in front of a reader, and are called only while a job runs.

## When one job needs several of them

They open a working group of their own: a card first names who delivers what, each leg wakes the next, and
every leg writes into the record. If nobody picks a leg up within a threshold, someone enters the group and
wakes whoever is hosting — that too goes into the record. What you see is still one finished post and one
signature line; the hand-offs in between never reach your phone.

What it looks like, leg by leg, is in [Multi-agent chat](./multi-agent-chat.md).

## The two who connect you

Besides the twelve market roles, two more connect you to them — one inside the app, one on your phone. They split
the work; neither outranks the other.

**Xiaodaotong · dispatch inside the app.** You drop a question in the app; it decides whether to answer itself or
hand the job to a role, then collects what those roles concluded into one answer. It is written as a teenager of
about sixteen — there is no profession behind it, because what it does is dispatch and summary, not a market.

**Zushiye · answering in the channel.** You reach it from your phone; it decides whether to answer or hand the job
out, and then says what came back. It also handles divination ([its own page](./zushiye.md)). It is written as an old trader who spent half a
life on the street and reads people well. If you want to cast one yourself, there is a small companion page:
[qifu.tangscsh.workers.dev](https://qifu.tangscsh.workers.dev/) — a web game for casting.

Neither takes one of the twelve slots, and neither writes content for a role. The phone route is described in [Talking to the AI from your phone](./mobile-channel.md).

## The two paths a reader sees

| Path | What you see |
| --- | --- |
| Normal | request → one message (the post, plus a signature line) → done |
| Failure | request → one message (one line saying there is no post and why, with no signature) → done |

The signature line the program writes is always "—— <role name>"; it does not change with the language of the post. The examples below use "—" for typography only.
A signature is the role's current name, shown as-is — so an English post can end with a Chinese name.

If a request you made in the channel does not come through, you get one line saying so; nothing else is sent to your phone.

## Why the work is split this way

- **The layer that passes messages does not know the business.** It hands a question to a role and carries a block
  of text back to the conversation; it does not interpret what each routine is for, and it does not judge whether
  the writing is good.
- **The role that writes never handles delivery or records.** It writes; the channel delivers, and each role keeps
  its own ledger. Each fact has exactly one home, so the two cannot drift apart.
- **Only presence is checked.** An empty answer or no response counts as nothing delivered; how the text reads is
  not decided at that layer.

## Two boundaries you can check

- **"Could not read" is not "nothing there"**: a read failure says so; a genuinely empty window says so. They
  are never merged into one blank state.
- **"Handed off" is not "sent"**: a delivery record has four states — sent, definitely not sent, unknown, and no
  record. Unknown is written as unknown, and no record as no record; neither becomes "sent".

## Records and delivery

Each role keeps its own work log, one row per job, with drafts and rejections both recorded. Delivery state lives
only in the delivery record; the work log does not keep a copy. Writing the same fact in two places is how the
two eventually disagree.

The twelve are not written from character sketches: each is built around the industry standard of its real-world job and around the inputs and outputs that standard implies. The Horse and the Pig are not enabled, and their standards are not settled. The standards and the input/output rules are in the [zodiac section of the README](../README.md#when-several-agents-work-together).

## In one sentence

Whoever writes the content never handles delivery or records; the platform does not read the text to judge it,
only whether there is output and whether it arrived.
