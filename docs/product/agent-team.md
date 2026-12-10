[English](./agent-team.md) | [中文](./agent-team.zh-CN.md) | [← Docs index](../README.md)

# How the agents work together

A MacroBay answer is not one model working alone. Several roles share the job, and a platform layer connects
them. This page describes what a reader sees and the boundaries that keep the pieces from drifting apart;
implementation details stay in the development docs.

## Who does what

| Role | Responsibility |
| --- | --- |
| Channel responder | Takes your message in the channel, decides whether to answer itself or hand the job to a role |
| Post writer | Turns the material into a finished post in its own style; never touches delivery or records |
| Market roles | One each for market state, macro releases, flows, perpetual positioning, news — each judging in its own way |
| The layer that passes messages | Hands a question to a role and carries a block of text back to the conversation; never judges what the text says |
| Routines | For example the post desk: ask for the draft → publish it → ask for the reasoning → write the record |

## The twelve market roles

Each role watches one slice; the badges in the hall are these twelve. **Horse and Pig are not enabled yet**:
they still appear in the table, but produce no records and no automatic conclusions.

| | | |
| --- | --- | --- | --- |
| <img src="../assets/agents/rat.png" alt="Rat badge" width="64"><br>**Rat · Market state**<br>Relative strength and where things stand | <img src="../assets/agents/ox.png" alt="Ox badge" width="64"><br>**Ox · Calendar**<br>Release schedule and readings | <img src="../assets/agents/tiger.png" alt="Tiger badge" width="64"><br>**Tiger · Fear & Greed**<br>Sentiment shifts and extremes | <img src="../assets/agents/rabbit.png" alt="Rabbit badge" width="64"><br>**Rabbit · Daily briefing**<br>One edition a day |
| <img src="../assets/agents/dragon.png" alt="Dragon badge" width="64"><br>**Dragon · Macro releases**<br>What a release means | <img src="../assets/agents/snake.png" alt="Snake badge" width="64"><br>**Snake · Posts**<br>Draft, review, publish | <img src="../assets/agents/horse.png" alt="Horse badge" width="64"><br>**Horse · Review**<br>Not enabled yet | <img src="../assets/agents/goat.png" alt="Goat badge" width="64"><br>**Goat · Funds & flows**<br>Stablecoins and ETF flows |
| <img src="../assets/agents/monkey.png" alt="Monkey badge" width="64"><br>**Monkey · News sentiment**<br>Polarity and strength across sources | <img src="../assets/agents/rooster.png" alt="Rooster badge" width="64"><br>**Rooster · Session opens**<br>Three opens a day | <img src="../assets/agents/dog.png" alt="Dog badge" width="64"><br>**Dog · Perpetual positioning**<br>Leverage building or unwinding | <img src="../assets/agents/pig.png" alt="Pig badge" width="64"><br>**Pig · Trading**<br>Not enabled yet |

## The two who connect you

Besides the twelve market roles, two more connect you to them — one inside the app, one on your phone. Two
different jobs, not a boss and an assistant.

| | |
| --- | --- |
| <img src="../assets/agents/chief.png" alt="Xiaodaotong badge" width="64"><br>**Xiaodaotong**<br>The one who greets you inside the app: you drop a question in, it decides who should handle it, hands the work out, and brings the result back to you | <img src="../assets/agents/founder.png" alt="Zushiye badge" width="64"><br>**Zushiye**<br>The one who answers you in the channel: it picks up your message on the phone, arranges for a role to do the job, and also handles divination readings |


## The two paths a reader sees

| Path | What you see |
| --- | --- |
| Normal | request → one message (the post, plus a signature line) → done |
| Failure | request → one message (one line saying where it stopped, no signature) → done |

The signature line the program writes is always "—— <role name>"; it does not change with the language of the post. Examples here may show "—" for typography only.
A signature is the role's current name, shown as-is; an English post carries that same name, so the line may contain Chinese characters.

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

## In one sentence

Whoever writes the content never handles delivery or records; the platform does not read the text to judge it,
only whether there is output and whether it arrived.
