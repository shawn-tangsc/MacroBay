[English](./README.md) | [中文](./README.zh-CN.md) | [← Repository home](../README.md)

# MacroBay

**Turn market information into analysis you can check.**

![MacroBay daily brief: one page, every number with its source and cutoff. The screenshot shows the Chinese interface.](./assets/screenshots/brief-hero-zh.png)

MacroBay is a local desktop app for reading markets with evidence. Open the dashboard, ask the
analyst agent what changed, and see the source and time boundary behind each number. It is not a
chat window that summarizes headlines without receipts.

The project is under active iteration. New AI capabilities and deeper investment-intelligence
coverage are part of the roadmap, not a one-off release.

## Try it in three minutes

```bash
pnpm install
pnpm dev
```

Full walkthrough: **[Quick start](./getting-started/quick-start.md)**.

1. **Settings → Model Service**: add a provider and its API key, enable it, and choose the default
   model for agents.
2. **Settings → Intelligence Sources**: enable the sources you have access to and add any required
   credentials.
3. Open **Intelligence** in the sidebar: it lands on the crypto dashboard.
4. Ask the analyst agent a question, for example: *What changed in the last macro release, and
   which assets does it affect?*

The answer should show what is known, what is missing, where the evidence came from, and the time
boundary it used.

## What you can do

- **Read the market picture** — a dashboard with macro context, cross-asset observations, capital
  conditions, and the latest published analysis.
- **Read the day in one page** — the daily briefing collects the same evidence into a single edition:
  what is being priced, what changed, and what to watch.
- **Ask why** — the analyst agent reads the same evidence and explains what changed, instead of
  producing an untraceable summary.
- **Check the number** — open the evidence behind a reading and see its source and observation
  boundary.
- **Follow a scheduled event** — the macro calendar keeps releases, revisions, and the cutoff time distinct.

## Data sources

The source catalog is curated rather than tied to one feed. It brings together a range of free and
low-cost platform integrations; enable only the sources you need. Some require your own account, API
key, or network access, and coverage varies by source.

## What an answer looks like

A useful answer separates four things:

```text
Facts        what the source actually says
Assumptions what the interpretation takes for granted
Conditions  what would change the conclusion
Gaps        what the available evidence cannot answer
```

It also states the **cutoff time** up to which the analysis is valid. If a later revision exists, a
historical answer does not silently use it.

## What it is not

- Not a trading bot, and it does not place orders.
- Not unconditional investment advice.
- Not a hosted service: data and credentials stay on your machine.
- Not a source of market data: bring your own provider and data-source credentials.

## Data and third-party services

The AGPL-3.0 license covers the code, not market data or provider content. MacroBay does not resell,
host, or proxy third-party data. Your use of a provider is governed by that provider's terms.

[Data and third-party services](./reference/data-disclaimer.md)

## Feedback

Issues and feature requests are welcome. Open an issue on the repository; feedback directly shapes
the roadmap.

## Current status

The app runs from source, and packaged installers ship too: the arm64 installer builds and ships with
each release; it was installed and used by a user on an Apple silicon machine during 0.4.0, but has not
been re-verified by a real install since 0.4.1. The Intel build ships but has not been verified on Intel
hardware. The Windows x64 installer builds in CI and on Windows 11 x64 and ships, with no real install
accepted yet (no Windows environment was available). Linux is not packaged. Both installers are
unsigned and not notarized. All five channels send and receive one-to-one messages, one channel at a
time. See [Status and limitations](reference/status-and-limitations.md).

## Documentation

- [Quick start](./getting-started/quick-start.md)
- [Installation](./getting-started/installation.md)
- [Download and install](./getting-started/download-and-install.md)
- [First run](./getting-started/first-run.md)
- [Product overview](./product/overview.md)
- [Analysis workflow](./product/analysis-workflow.md)
- [Macro calendar](./product/calendar.md)
- [The Ox's macro calendar](./product/ox-macro-calendar.md)
- [Traceability](./product/traceability.md)
- [Crypto Market Analyst](./product/crypto-market-analyst.md)
- [For professionals](./product/for-professionals.md)
- [For newcomers](./product/for-newcomers.md)
- [News sentiment](./product/news-sentiment.md)
- [Analyst agent](./product/analyst-agent.md)
- [How the agents work together](./product/agent-team.md)
- [Multi-agent chat](./product/multi-agent-chat.md)
- [Talking to the AI from your phone](./product/mobile-channel.md)
- [Zushiye: the one who answers in your channel](./product/zushiye.md)
- [The Snake's newsroom](./product/newsroom.md)
- [The Dog's perp cockpit](./product/dog-cockpit.md)
- [Architecture](./platform/architecture.md)
- [Roadmap](../ROADMAP.md)
- [Git workflow](./development/git-workflow.md)

### Building on the platform

- [Development setup](./development/setup.md)
- [Testing](./development/testing.md)
- [Packaging and release](./development/packaging.md)
- [Release note body limits](./development/release-notes.md)
- [Adding a product](./development/adding-a-product.md)

### Components and UI standards

- [State components](./development/ui-state-components.md)
- [Loading Standard](./development/loading-standard.md)
- [Icon buttons](./development/icon-button.md)
- [Status pills](./development/status-pill.md)
- [Filter chips](./development/filter-chip.md)
- [Tabs](./development/tabs.md)
- [Segmented](./development/segmented.md)
- [Drawers](./development/drawer.md)
- [Side panels](./development/side-panel.md)
- [Modals](./development/modal.md)
- [Confirmation dialogs](./development/confirm.md)
- [Toasts](./development/toast.md)
- [Tooltips](./development/tooltip.md)
- [Popovers](./development/popover.md)
- [Menus](./development/menu.md)
- [Structured text](./development/structured-text.md)
- [Disabled controls and their reason](./development/disabled-hint.md)
- [Closing a container that holds unsaved input](./development/unsaved-changes.md)
- [Charts](./development/charts.md)

## License

[AGPL-3.0](../LICENSE) © 2026 MacroBay contributors
