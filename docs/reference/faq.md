[English](./faq.md) | [中文](./faq.zh-CN.md)

# FAQ

## Do I need a model provider account?

Yes. MacroBay does not bundle a model or a hosted proxy. Add an enabled provider and its API key in
**Settings → Model Service**.

## Does my data leave the machine?

Application data stays in the local `userData` directory. Requests go to the model provider and the
data sources you configure, through the platform network adapters. There is no MacroBay analytics
service.

## Which models can I use?

Any model that the configured provider exposes and that satisfies the task. Ordinary chat has
broader compatibility than the agent runtime, which expects a Claude Code-compatible Messages
route. The agent model picker shows the models that meet the runtime constraints.

## Why does an analysis need an `asOf` time?

Because a conclusion must state what information was available at that moment. Without a boundary,
a historical query can accidentally use later revisions and produce a result that could never have
been known at the time.

## Why do some tools need approval?

Tools that read local files, run commands, or change state can affect the machine. The approval row
shows what will run. You can allow or deny it; a denied call stops with a reason.

## Why did the agent ask me a question instead of answering?

Some choices change the analysis, such as a comparison window or a baseline. The structured
question card returns your answer to the runtime as data instead of asking the model to parse a
free-form message.

## Are channels available?

Channels can be created and enabled, and **several can be active at once**: each enabled channel gets
its own copy and its own delivery result. What works is **one-to-one chat messages**; in-group @mentions
and channel posts are only partly verified. All five adapters — Telegram, Slack, Discord, QQ and Lark —
ship in this version and were each verified with real credentials. **WeChat cannot be connected in
this version.** See [Status and limitations](./status-and-limitations.md).

## Can a post be sent directly to X or Xiaohongshu?

No. Posts go only to the chat channels you have enabled (Telegram, Slack, Discord, QQ and Lark); there
is no X or Xiaohongshu publishing adapter yet. See [Status and limitations](./status-and-limitations.md).

## Does it work on Windows or Linux?

macOS is the primary development and build platform; it was actually installed and used during 0.4.0,
and has not been re-verified by a real install since. A Windows x64 installer exists but has not had a
real-hardware install check; Linux is not packaged. Neither has end-to-end validation. Treat them as
experimental and report concrete failures.

## Can I use it without a dashboard or live data?

It needs configured source credentials and a model key to show you anything. Sources that need no credential
still collect; whatever cannot be read is reported as a gap rather than filled with a value that reads like
data.

## Is the analysis investment advice?

No. It is decision support. Outputs describe evidence, assumptions, conditions, and gaps; they are
not unconditional buy or sell instructions.

## How do I back up or migrate?

Back up the Electron `userData` directory. It contains settings, conversations, local databases, and
credentials protected by the OS keychain. Treat the backup as sensitive.

## Can I use it commercially? Can I modify it?

Yes. The project is AGPL-3.0. Using, changing, self-hosting and sharing it need no permission and
no payment. The one thing
not allowed: running a modified version as a hosted service for others while keeping your changes
closed. Data is outside this license.

## How do I report a bug?

Include the OS version, whether you ran from source or a package, the exact UI error, and relevant
logs with credentials and personal paths removed.

## Next

- [Status and limitations](./status-and-limitations.md)
- [Privacy and security](../platform/privacy-and-security.md)
