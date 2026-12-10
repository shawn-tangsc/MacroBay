[English](./agent-team.md) | [中文](./agent-team.zh-CN.md) | [← Docs index](../README.md)

# How the agents work together

A MacroBay answer is not one model working alone. Several roles share the job, and a platform layer connects
them. This page describes what a reader sees and the boundaries that keep the pieces from drifting apart;
implementation details stay in the development docs.

## Who does what

| Role | Responsibility |
| --- | --- |
| Channel responder | Takes your message in the channel, decides whether to answer itself or hand the job to a role; says "on it" once the job is accepted |
| Post writer | Turns the material into a finished post in its own style; never touches delivery or records |
| Market roles | One each for market state, macro releases, flows, perpetual positioning, news — each judging with its own skill |
| Platform layer | Ask one role a question and get the text back; deliver a block of text to the conversation that started the request; provide caller context and a workflow registry |
| Product layer | One concrete workflow, for example the post desk: ask for the draft → publish it → ask for the reasoning → write the record |

## The twelve market roles

Each role watches one slice; the badges in the hall are these twelve. **Horse and Pig are not enabled yet**:
they still appear in the table, but produce no records and no automatic conclusions.

| | | |
| --- | --- | --- | --- |
| <img src="../../assets/brand/agent-rat.jpg" alt="Rat badge" width="64" height="64"><br>**Rat · Market state**<br>Relative strength and where things stand | <img src="../../assets/brand/agent-ox.jpg" alt="Ox badge" width="64" height="64"><br>**Ox · Calendar**<br>Release schedule and readings | <img src="../../assets/brand/agent-tiger.jpg" alt="Tiger badge" width="64" height="64"><br>**Tiger · Fear & Greed**<br>Sentiment shifts and extremes | <img src="../../assets/brand/agent-rabbit.jpg" alt="Rabbit badge" width="64" height="64"><br>**Rabbit · Daily briefing**<br>One edition a day |
| <img src="../../assets/brand/agent-dragon.jpg" alt="Dragon badge" width="64" height="64"><br>**Dragon · Macro releases**<br>What a release means | <img src="../../assets/brand/agent-snake.jpg" alt="Snake badge" width="64" height="64"><br>**Snake · Posts**<br>Draft, review, publish | <img src="../../assets/brand/agent-horse.jpg" alt="Horse badge" width="64" height="64"><br>**Horse · Review**<br>Not enabled yet | <img src="../../assets/brand/agent-goat.jpg" alt="Goat badge" width="64" height="64"><br>**Goat · Funds & flows**<br>Stablecoins and ETF flows |
| <img src="../../assets/brand/agent-monkey.jpg" alt="Monkey badge" width="64" height="64"><br>**Monkey · News sentiment**<br>Polarity and strength across sources | <img src="../../assets/brand/agent-rooster.jpg" alt="Rooster badge" width="64" height="64"><br>**Rooster · Session opens**<br>Three opens a day | <img src="../../assets/brand/agent-dog.jpg" alt="Dog badge" width="64" height="64"><br>**Dog · Perpetual positioning**<br>Leverage building or unwinding | <img src="../../assets/brand/agent-pig.jpg" alt="Pig badge" width="64" height="64"><br>**Pig · Trading**<br>Not enabled yet |

## The two paths a reader sees

| Path | What you see |
| --- | --- |
| Normal | request → "on it" → the post → a signature line → done |
| Failure | request → "on it" → "failed, stuck at X" → done |
| Failed up front | request → "could not arrange it, stuck at X" → done (no "on it") |

Only a request you made yourself gets that follow-up; work the system does in the background stays quiet.

## The division contract

- **The platform does not know the product.** It offers "ask a role one question", "deliver a block of text"
  and caller context. It does not interpret what a workflow means: products register workflows, and the
  platform only routes by the registered name. An unknown name is refused, never silently treated as the default.
- **The product writes its records inside its own call stack**, not through a platform callback into the product.
- **The role only writes content.** Delivery and records are not its job.
- **The platform does not judge what the model wrote**: no parsing, no splitting, no cropping by content.
  Only an empty answer or no response counts as "nothing to deliver". Whether a draft reads like a report is a
  matter for the role's own writing rules, not for the host to block.

## Two boundaries you can check

- **"Could not read" is not "nothing there"**: a read failure says so; a genuinely empty window says so. They
  are never merged into one blank state.
- **"Handed off" is not "sent"**: a delivery record has four states — sent, definitely not sent, unknown, and no
  record. Unknown is written as unknown, and no record as no record; neither becomes "sent".

## Records and delivery

Each role keeps its own work log, one row per job, with drafts and rejections both recorded. Delivery state lives
only in the delivery record; the work log does not keep a copy. Writing the same fact in two places is how the
two eventually disagree.

## In one sentence

Whoever writes the content never handles delivery or records; the platform does not read the text to judge it,
only whether there is output and whether it arrived.
