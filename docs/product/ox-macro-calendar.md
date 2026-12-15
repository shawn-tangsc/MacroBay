[English](./ox-macro-calendar.md) | [中文](./ox-macro-calendar.zh-CN.md) | [← Docs home](../README.md)

# The Ox's macro calendar: who watches the schedule

This screen belongs to **Ox · event desk**. The calendar icon at the top right of the dashboard opens it; the
title is **Key indicators · expected changes**. Close it and you are back on the page you came from, with the
dashboard exactly as it was — it is a layer over that page, not a new one.

![The Ox's macro calendar: the rate expectation line, the rate path and three core indicator cards on top, the December release calendar below](../assets/screenshots/ox-macro-calendar-zh.jpg)

*The screenshot shows the Chinese interface; the layout is the same in either language.*

## Top: the three numbers that matter most

- **Rate expectation**: a 0 to +30bp scale marking the implied move the market prices for the coming meeting
  (20.0bp in this shot), with the change since the previous day beside it.
- **Rate path**: the implied probability of a move at the next meeting (here "a 25bp hike in January, 78.9%"),
  with four lines under it — the next meeting date and days left, the current policy band, the SEP median, and
  the last meeting's outcome. The card names its source (polymarket) and its freshness, and opens a detail view.
- **Three core indicator cards**: CPI year-on-year, nonfarm payrolls, core PCE. Each gives three things — **when
  it is next released and how many days away**, **what the market expects for this release** (year-on-year,
  month-on-month, core year-on-year, core month-on-month, and whether that is above or below forecast), and
  **when those expectations were observed**. Where there is no forecast, the cell says "no forecast yet" rather
  than reusing an old number.

Why only three: the calendar does not tile hundreds of indicators. It keeps the three that get priced directly
and sets them beside the rate path.

## Bottom: the month's release calendar

One grid per month. Each day carries its event count and event names, with marks for **released / upcoming /
today / holiday / tier-one indicator / market-structure day / major expiry**; today is highlighted. The top of
the grid turns the page, jumps **back to this month**, opens **calendar settings**, and can push
**"the next 24 hours to my phone"** — that day's schedule, straight to your phone.

## Three things you can start from here

Two sit at the right of the title bar, one above the calendar:

- **Ask the Dragon to read it**: hands this moment's macro readings to Dragon · macro desk for a written read.
  (The rates and policy-path line is still the Dragon's; **calendar release interpretations belong to the Ox**,
  in the event details.)
- **Send to enabled channels**: sends the key indicators on this screen to the channels you have enabled.
- **The next 24 hours to my phone**: a schedule reminder only, no interpretation.

## What the Ox does here

The Ox is the announcer and the reader of this block: it **reads each release's time and time left on the
calendar** (reminders at 24 hours, 2 hours, 1 hour and 10 minutes before are only part of that), and **once the
release lands** it explains the miss or the beat in its own voice — how far the actual came from the forecast,
and what that means for which market.

It does not give you price levels and does not decide for you; and an event that is not in the calendar does not
get invented.

## Where to go next

- Every detail of this screen — the five buckets behind the rate path, how to read an event's state, the mapping
  rules, the 841 indicator codes and 524 collected events, where the data comes from — is on the
  [macro calendar](./calendar.md) page and is not repeated here.
- Where the Ox sits among the twelve, and how the roles divide the work, is in
  [How the agents work together](./agent-team.md).
- How a job is handed from role to role is in [Multi-agent chat](./multi-agent-chat.md).
