[English](./mobile-channel.md) | [中文](./mobile-channel.zh-CN.md) | [← Docs home](../README.md)

# Talking to the AI from your phone

There is a second way in, besides the app: your phone. Connect it to a channel, send a message there, and it
answers there — no computer open, no screen of yours taken up.

![A channel thread on a phone: messages you sent yourself, alongside long messages pushed by the Monkey (news sentiment), the Ox (calendar broadcast), the Rabbit (briefing desk) and the Snake (news desk)](../assets/screenshots/mobile-channel-chat-zh.jpg)

*The screenshot shows the Chinese interface; the layout is the same in either language.*

## The one who answers you in the channel is Zushiye

What replies on your phone is not one of the twelve desks — it is **Zushiye**: it decides whether to answer the
line itself or hand it to a role, and then says what came back. It also handles divination; to cast one
yourself, there is a small companion page: <https://qifu.tangscsh.workers.dev/>.

Its place among the roles is on the [How the agents work together](./agent-team.md) page, with its own page in
[Zushiye](./zushiye.md); it is not repeated here.

## What the screenshot shows

The same set of roles, through a different door. The channel holds your own messages and messages pushed out by
the roles — **Monkey · news**, **Ox · calendar broadcast**, **Rabbit · briefing desk** and
**Snake · news desk** all post there; ask something in the channel and whichever role takes the job answers
there too.

In other words: the roles you see on the desk are working from your phone as well; only the output travels
through the channel.

## Which channels, and where the edges are

- **Five can be connected**: Telegram, Slack, Discord, QQ and Lark.
- **Only one is active at a time**: enabling a new one turns the previous one off, and a message still in
  flight on the old channel leaves a "not delivered: the channel just changed" record instead of disappearing.
- **One-to-one chat messages work in both directions**; in-group @mentions and channel posts are only partly
  verified, so report what you hit.
- **WeChat cannot be connected in this version** — do not read it as "supported later".

The full channel status is in [Status and limitations](../reference/status-and-limitations.md); common questions
are in the [FAQ](../reference/faq.md).

## Where the data lives

The phone is only a door. Collection, storage, snapshots and analysis all run on your own machine; the channel
just delivers the result to your hand. That also means the desk on the machine keeps working while the channel
is down — only the phone leg is quiet for a while.

## Where to go next

- What each role owns: [How the agents work together](./agent-team.md)
- How a job is handed between roles, and what a review card looks like: [Multi-agent chat](./multi-agent-chat.md)
- The screen the Ox watches: [The Ox's macro calendar](./ox-macro-calendar.md)
