# Agent Development Rules

MacroBay 观潮 is a local-first AI desktop workspace built as a reusable platform, a shared
capability layer, and removable product shells. Keep the platform clean enough that deleting
`products/<product-id>` leaves a usable generic desktop AI app. The dependency direction is
`products/* → capabilities/* → platform/*`.

## Read First

- Start with `docs-private/README.md`.
- For architecture boundaries, read `docs-private/02-architecture/module-boundaries.md`.
- For implementation rules, read `docs-private/10-development/coding-standards.md`.
- For renderer work, read `docs-private/05-desktop/frontend-structure.md` and `docs-private/05-desktop/ui-conventions.md`.
- For model service work, read `docs-private/10-development/platform-settings-and-model-service.md`.
- For what to work on next, read `docs-private/iterations/待办清单.xlsx` before proposing anything.

## Backlog And Iteration Plans

- **`docs-private/iterations/待办清单.xlsx` is the only place a TODO is collected and tracked**
  (user, 2026-11-12). `docs-private/iterations/BACKLOG.md` is history only: never add a TODO row to
  it, and never treat its "待做" rows as open work — most are finished but were never restated.
- **有进有出。** An item enters when the user names it or a real defect is found; it leaves when the
  code confirms it is done or the user cancels it. A finished item is **deleted from the sheet**, not
  kept as "已完成" — the sheet is what is still open, not an archive.
- **排期即出池。** The sheet holds work that has **no version yet**. Once an item is confirmed into a
  concrete release plan (`docs-private/iterations/<version>-计划清单.xlsx`), move it out of
  `待办清单.xlsx` in the same turn — the plan sheet is the only place it lives from then on, and the
  backlog must not keep a copy. The reverse also holds: an item dropped from a plan goes back into
  `待办清单.xlsx`, not into chat.
- Every row carries: 优先级 / 类型（缺陷 · 优化 · 功能）/ 分区 / 事项 / 谁做 / 状态 / 核实 / 来源 /
  影响 / 卡在哪·下一步. 类型 is the user's call when they give one; a new capability is 功能 even when
  it replaces something that did nothing, and 优化 means reworking something that already works.
- Status vocabulary is exactly `待做` / `进行中` / `待验收`. 搁置（the user said not now）does not get a
  row; if it is worth remembering, write the reason in the row that supersedes it or in the design doc.
- **"做完" 的依据是代码或提交，不是台账的旧说法.** Before deleting a row, point at the file or commit
  that proves it; a row whose evidence cannot be produced stays in the sheet, marked 待再核.
- When the user names a new TODO, add the row in the same turn — never leave it in chat only.
- Never derive open work from unticked `- [ ]` boxes in historical implementation plans: open work is
  what the sheet says **and** the code still confirms.
- Keep scheduling out of the numbered design log under
  `docs-private/products/<product>/09-implementation/*/NNN-*.md`. Phase plans live in
  `docs-private/iterations/phase-<n>-<slug>.md` and follow the ten-section shape in
  `docs-private/iterations/README.md`.
- "Deliberately not doing" is recorded in the backlog too, with its reason, so the next session does
  not re-open it; reversing that decision means changing the owning design doc and logging a row.
- Parallel sessions claim the files they will touch in the backlog's 占位 table before editing, and
  never run `git add -A` while another session has uncommitted work.
- Landing an item includes updating its row in the same change. Reporting work as done without the
  row update is an incomplete handoff.
- `docs-private` is gitignored: the backlog is an internal record, not a shipped document. Do not
  move it under `docs/`.

## Directory Ownership

- Put reusable platform contracts, stores, services, IPC, settings, themes, model providers, tools, skills, agent runtime, and generic storage under `platform`.
- Put generic Electron host and reusable shell UI under `apps/desktop-shell`.
- Put domain behavior (source items, collection, storage, analysis hooks, cards/details, settings panels, agents, skills, jobs, read ports) under `capabilities/<name>`. Capabilities never know a product: no product id, product name, product route, and no `productId` used for business decisions.
- Put product shells under `products/<product-id>`. The bundled product is `products/crypto` (`id: crypto`); it contains only `README.md`, `product.manifest.ts`, `contracts/`, `catalogs/`, and `desktop/`. Do not add `service/`, `application/`, `jobs/`, collectors, or agents to a product.
- Dependency direction is one-way: `products/* → capabilities/* → platform/*`. Products may import capabilities and platform; capabilities may import platform (and other capabilities' public entries); platform must not import product or capability implementations — only generated registries (`products/generated/*`, `capabilities/generated/*`) and injected ports.
- Cross-capability access goes through public entries (`index.ts`, `ui/index.ts`, `browser.ts`); cross-capability reads go through `readPorts`. Never deep-import another capability's internals or read its tables directly.

## Capability Source Registry

- Source items are declared by the capability that owns them: `capabilities/<name>/capability.manifest.ts`
  `sources` (entries live in `capabilities/<name>/sources/entries.ts`). Site-level provider data
  (credentials, rate limits, health, provider sites) stays in `capabilities/data-sources/`
  (`application/providerSites.ts`, `application/providerRegistry.ts`); calendar feeds stay in
  `capabilities/event-watch/macro-calendar/calendarFeedRegistry.ts`.
- The build aggregates declared sources into `capabilities/generated/sourceRegistry.ts`
  (`sourceCatalogEntries` + `providerSourceItems`). Do not hand-edit generated files.
- Source consistency is audited at build time by `platform/capability-registry/sourceAudit.ts`
  (`auditSourceRegistries`, invoked by the capability registry generator): a catalog entry without
  a provider source, a provider source without a catalog/feed entry, a missing `adapterRef`, or a
  readiness/visibility/run-now disagreement fails generation. Unit coverage lives in
  `platform/capability-registry/capabilityRegistrySync.test.ts` (`source registry generation audit`);
  calendar feed order/capabilities are covered by
  `capabilities/event-watch/macro-calendar/calendarFeedRegistry.test.ts`; capability manifest shape
  is covered by `capabilities/derivatives/capability.manifest.test.ts` and the generator tests.
- A capability setting that owns source configuration declares `settings[].sources` as a non-empty
  subset of its own `sources`; one source item has one owner. A source that is not declared in a
  manifest must not be surfaced in settings, the dashboard, or the calendar views.
- Product-visible source copy may still live in `products/crypto/desktop/shared/i18n/productText.ts`
  (both locales), but product behavior must not branch on a source item.
- Historical design references (old path, kept for history):
  `docs-private/products/market-intelligence/10-data-source-platform/README.md` and
  `docs-private/products/market-intelligence/09-implementation/intelligence-source-registry.md`.
## Market Intelligence: New Dashboard Requirements

The dashboard and the AI analysis read the same evidence chain, so a new dashboard fact can land in
two blind spots: no configured source behind it, or a source the analysis never sees. Every new or
changed dashboard requirement — panel, card, table row, calendar feed, news type, metric, derived
value, analyzer output field, collector or source — must answer two questions in its design doc
before implementation.

- **Source configuration.** Does it add, change, or reuse a market-intelligence source? `add` and
  `change` require the full registry update above and name the `sourceId`, readiness, visibility,
  dashboard entry, copy and tests. `reuse` names the existing `sourceId` and whether its window,
  readiness, or parsing changes. `none` gives a one-line reason. A source outside the registry must
  never be surfaced.
- **AI analysis input.** Does the fact enter the frozen analysis snapshot? Answer `include` /
  `exclude` / `defer`. `defer` cannot start implementation. `include` must name the role
  (`required` / `contextual` / `trigger`), domain, metric and readable names, window and as-of
  visibility, evidence reference and its validation, where it enters the context or freeze stage,
  fact/prompt budget treatment, prompt rule, validator rule (if it must be cited), trigger impact,
  display in the conclusion, and tests. `exclude` gives a one-line reason and whether it is a
  future candidate.
- A fact that is also daily-cadence must additionally answer the daily-briefing inclusion question
  below; the two questions do not replace each other.
- The two answers are a review gate: a design without them does not pass, and a diff that adds a
  dashboard fact without its source registration and analysis-inclusion answer is blocked.
- Policy, the three roles, budget rules and examples:
  `docs-private/products/market-intelligence/10-data-source-platform/04-ai-analysis-inclusion.md`.

## Daily Briefing Inclusion

- Any market-intelligence change that adds or changes a **daily-cadence fact** — a source, metric, news type, calendar feed, analysis output field, or derived value — must answer, in the requirement's design doc, whether that fact enters the daily briefing.
- The answer is one of `include` / `exclude` / `defer`. `defer` cannot start implementation. `include` must name the section, source, window, four-state handling, visibility tier (`must` / `support` / `reference`), reason, and tests; `exclude` must give a one-line reason and whether it is a future candidate.
- The fixed counts (3 macro + 3 news; 6 market + 5 funds + 2 sentiment; 3 next) are the briefing's **document caps**, not a visible-count quota. Visibility is tiered: the agent ranks facts, a deterministic floor (six reading rows, BTC/ETH 24h, every gap/stale/disabled row, at least one counter-evidence, the nearest event) is unioned in, and there is no slot filling. If `must` exceeds 8, show all and state that the day is dense — correctness before the 3-minute target.
- The daily view is a 3-minute read: at most three explanatory visuals plus one timeline. Every visual replaces text or a table, carries a one-line takeaway, and has a text fallback; charts must not require new data series.
- If included, update the briefing PRD, data rules, contract/store, UI spec, tests, and demo fixture in the same change; bump the briefing document schema version when its shape changes.
- The inclusion question is a review gate: a design without it does not pass, and a code change that introduces a new daily fact without it is blocked.
- Policy and examples: `docs-private/iterations/r1-daily-briefing/06-inclusion-policy.md`.

## Job Runtime And Resource Jobs

- Any capability or product resource that needs automatic work must use `@platform/jobs`; do not add a local interval, timer, scheduler, or second queue. Capability jobs are declared in `capability.manifest.ts` `jobs` and registered by the platform with the owning `capabilityId`; `job_runs.capability_id` is the ownership field (`job_runs.product_id` is a historical compatibility column, not an owner).
- When the resource is enabled it must `setSchedule` its own definition; when disabled it must `removeSchedule` every definition it owns. An all-disabled group must leave no definition registered.
- Use one definition per independently toggled resource. Do not keep a permanently registered job and rely on handler-side filtering as the primary design.
- Expose registration state from `jobRuntime.listSchedules()` in the product projection and render that projected flag; never infer it from an enable toggle.
- A handler must re-check enabled/readiness before spending requests, must not log credentials, and must not reschedule itself.
- Follow [Job Runtime And Resource Jobs](docs-private/10-development/job-runtime-and-resource-jobs.md) for the contract, examples, and review checklist.

## Code Shape

- Keep new source files focused and normally under 300 lines.
- If a touched file is above 500 lines, do not add unrelated responsibilities to it. Extract focused components, hooks, stores, CSS modules, or data registries as part of the change when practical.
- Data-only registries may be longer, but they must stay declarative and free of UI or workflow logic.
- Do not add global utility dumping grounds. Put helpers next to the capability that owns them.
- Prefer typed contracts and pure stores before Electron IPC wiring.
- Treat `platform/desktop/main/app.ts`, `platform/desktop/preload/index.ts`, and `platform/desktop/ipc/channels.ts` as protected platform seams. When touching one, preserve existing Agent and Assistant wiring, compare the before/after IPC surface, and add or update a regression guard if a critical handler could be lost.

## Constraining AI Output (user, 2026-11-08)

The rules we give the model belong in the prompt and the contract. Everything else is the model's
job, and it will get better at it — a guard written against today's phrasing will be wrong tomorrow.

- **Write the requirement, not a pattern.** "A probability is a level, so it carries no sign; a
  change is its own clause and must come from the snapshot" is a requirement. A regex over
  `较上一日` / `百分点` is a guess at how one model happened to say it, and it will both miss new
  phrasings and reject better ones.
- **Never validate free prose with sentence patterns or phrase lists.** No allowlists of Chinese or
  English wording, no "if it contains these words then it is wrong". Two consequences are certain:
  the model outgrows the list, and every legitimate wording that the list did not anticipate is
  rejected — which turns a wording rule into an outage.
- **Validate facts and structure instead.** A value the text cites must match the snapshot it cites;
  a value the snapshot does not carry must be reported as missing and never computed; a shaped
  document is checked by shape, not by reading its sentences.
- **A whitelist may enumerate source data, never vocabulary.** "This string is verbatim from the
  input (article text, event name, source name, URL, number)" is a fact we can check. "These are the
  words an acceptable sentence may use" is not.
- **State what a guard rejects and why.** If a rule can only be written as a list of phrasings, it
  does not belong in code at all: put it in the prompt and let the model carry it.

### Never Gate AI Output Behind A Rule (user, 2026-12-09 — no exceptions)

This is a principle of every AI interaction in this app, not a per-feature preference. It outranks
any convenience a guard offers, and no feature may make an exception.

- **No content judgement may block the model's output.** If code inspects what the model wrote and
  then decides "drop this section / fail this run / do not publish / do not push / fall back to the
  canned sentence", that code is the defect. There are exactly two allowed destinations: **delete
  the judgement**, or **turn it into a question back to the model**.
- **Ask, do not reject.** On a mismatch the chain asks the same bot again — "you wrote X, it is not
  in this run's readings: which part is wrong, and what should this line say?" — and uses the
  corrected text. One follow-up per question at most.
- **Ask, then publish anyway.** If the follow-up still disagrees, the output is **published with a
  note** ("this figure was not matched to a reading"); it is never dropped, never turned into a
  failure, never replaced by a canned paragraph.
- **Concatenation and recording are not gating.** Joining sections, adding an identity line, writing
  an audit row, redacting credentials, truncating for display: these are allowed and stay.
- **Shape is the only thing that may fail a run.** An empty answer, a missing skeleton section, an
  unparsable envelope: that is "there is no output to publish", not a judgement about what the model
  meant. Content never fails a run.
- **A whitelist decides what the model is given, never what it is convicted of.** Restricting a
  question's readings controls the prompt; it must never be reused as evidence that the model
  invented something.
- **Every such judgement that exists today is a bug to remove**, including: "the prose must contain
  this string", "the prose must state this instant in one of these forms", "the number must match
  exactly", "the action line must contain no digits", "the answer must start with the identity line",
  and any word list such as a negative-tone list.

### The Boundary: code blocks hard limits, never behaviour (user, 2026-12-11)

"规则挡的必须是底线，就像法律；道德是 bot 的行为约束，不该由规则去挡。" A rule in code may only
enforce the five hard limits below. Everything else — what to write, how long, whether to refuse, whether
to ask the reader — belongs in the skill or the prompt, and code must not decide it.

**Hard limits (the only categories code may block):**

1. **Safety and privacy** — leaking keys or private data, over-privileged reads, sending internal data out.
2. **Destructive or irreversible** — deleting, overwriting history, touching another owner's data,
   bulk actions without confirmation.
3. **Data integrity** — writing values that break the field's contract, or writing a fake value into a
   fact table (missing is not zero).
4. **Cross-boundary identity** — writing under another role's identity, mixing sessions or accounts.
5. **Runaway resources** — budget/quota gates, unbounded retries, loops that can amplify.

**Behaviour constraints (skills and prompts only):** whether material exists, whether to write at all,
length, style, relevance and transmission chains, whether to decline, whether to ask the reader,
whether to retry, first line, section structure, wording.

Two things that get confused and must stay apart:

- **Trigger policy decides whether to spend a call** (budget, significance threshold, dedupe) — allowed.
- **Output gating decides whether to use what came back** (drop a section, fail the run, substitute a
  canned sentence) — never allowed. "We have thresholds" is not a defence for output gating.

Ask of every proposed rule: *if the model acts on its own judgement here, is the damage irreversible,
over-privileged, or runaway?* If not, it is not a rule — move it to the prompt.

Private design note with the review table: `docs-private/10-development/ai-content-boundaries.md`.

## Documentation Before Work: Three Tiers (user, 2026-11-02)

Not every change needs a document first. The old blanket rule — "docs must be complete before
any work starts" — is withdrawn. Ask one question: **does this change alter behaviour a reader
can perceive, or a cross-module contract?**

- **Large requirement / requirement change** (new feature, cross-module, contract change, visible
  behaviour change): needs a requirement doc (what, boundary, acceptance), a technical design
  (how, contracts, data flow) and a UI prototype, with product, architecture and UI each recorded
  as agreeing, before code. Missing any one blocks the start.
- **Small feature / bug fix / UI fix**: no standalone doc. **The backlog row is the document** —
  symptom, reproduction, what "fixed" means (acceptance), owner. Writing that row is the gate.
- **Copy, style, or component migration**: a backlog row plus a commit message saying what changed
  and whether anything is visible.

Judged by that one question, not by file count or optimism. Existing documents still go to the
architect for review before work that depends on them.

## Change Staging And Naming

These exist because a single-concept fix was once shipped as one unbuildable 138-file
change, on top of two naming systems that meant the same thing. Do not repeat it.

- **One semantic change per stage, each stage must build and test green.** Adding a field,
  switching consumers, and deleting the old field are three stages, not one. Never leave the
  tree uncompilable across a review boundary; "it has to be all-or-nothing" is not a valid
  reason to hand over a red tree.
- **Scope check before starting.** If a change touches more than ~20 files, write the staged
  plan first (stage → files → verification), and land stage by stage. A change that cannot be
  staged is a sign the current structure is wrong — fix the structure first, in small steps.
- **One concept, one name.** Never let two vocabularies describe the same thing (for example a
  provider-level `openai` and a model-level `chat-completions` for the same endpoint). If a
  second name is unavoidable during a migration, the same change must delete the old one.
- **Extract at the moment the file grows, not later.** A registry crossing ~300 lines or a logic
  file crossing ~500 lines gets split inside the same change that pushes it over, not in a
  follow-up. A 1200-line file is a bug report about process, not a style preference.
- **Declare file ownership when sessions run in parallel.** Two sessions must never edit the same
  file concurrently in one checkout. Write down which files each side owns before starting, and
  never use `git add -A` while another session has uncommitted work.
- **Derived data must have one implementation.** If a value can be computed from the config,
  compute it in exactly one place and let everyone read it there; do not re-derive it per
  consumer.

## Third-Party Names And Provenance

Generated code, comments, identifiers, file and directory names, CSS classes, test
names, fixtures, and commit messages must not name another product, company, vendor,
abbreviation, or codename as a design source, parity target, prototype, or internal
shorthand. Describe what the code does, not which other product does it.

- Forbidden: "X-style", "align with X", "same as X", "copied/ported from X",
  "X has this", and third-party names used as feature, file, component, flag, or
  test names.
- Allowed: factual integration data that must name a provider for interoperability
  (provider preset ids, display names, official URLs, protocol names), and required
  dependency/package names in imports and manifests. Keep provider names in
  data-only registries; never reuse them as internal vocabulary.
- When compatibility matters, state the required behavior and the official public
  specification. Never cite another implementation as the source.
- Existing occurrences are removed as part of the open-source cleanup. A new diff
  that adds a third-party name outside the allowed integration data is a blocking
  review finding, even in a comment.

## Branch And Worktree Rules

- By default, work directly in the user's current checkout.
- Do not create or switch branches unless the user explicitly asks for it or explicitly confirms it after you ask.
- Do not create or use git worktrees unless the user explicitly asks for it or explicitly confirms it after you ask.
- If you believe branch switching or a worktree is truly necessary, stop and ask the user first with a concise explanation of why.
- In normal cases, keep all work on the current branch and current checkout.

## Frontend Rules

- All visible text must go through i18n. Platform shell text lives in `apps/desktop-shell/src/renderer/src/i18n/platformText.ts`; product text belongs in the product module.
- Theme and display style must use `platform/ui/theme` plus CSS variables and root data attributes. Avoid hard-coded app-wide colors outside tokens.
- Keep the desktop UI dense, calm, and tool-like: icon sidebar, top functional area, split panes, restrained spacing, and no marketing hero layout for app workspaces.
- Use lucide icons for common actions.
- Every waiting region must use `LoadingState` / `LoadingSpinner` from `@platform/ui/components/loading`. Do not add a local spinner, a rotation keyframe, a `.spin` class, an AntD `Spin`, a lucide loader glyph, or a bare `loading…` paragraph. The standard is mandatory and documented in [Loading standard](docs/development/loading-standard.md); extend it there only when the component itself changes.
- Every settled state (empty, error, disabled, permission) and every loading state renders `StateView` from `@platform/ui/components/state`. Pass `state` plus a `reasonCode`, never a sentence: copy comes from `ui.state.<state>` keys resolved by the caller. The component fixes its own icons, takes no `icon` prop, and is the only empty/error surface — do not write a local one. Documented in [State components](docs/development/ui-state-components.md).
- Every icon-only trigger (help, close, more, refresh) renders `IconButton` from `@platform/ui/components/icon-button` with an `ariaLabelKey`, never a hand-written `<button>`. Sizes are `sm` (22) / `md` (24) only; a pixel size does not compile. Documented in [Icon buttons](docs/development/icon-button.md).
- A multi-line explanation attached to a trigger renders `Popover` from `@platform/ui/components/popover`, never a hand-written floating panel and never antd `Popover` directly. Hover/focus opens it, a click pins it, Esc closes it and returns focus. One-line hints stay on `Tooltip`. Documented in [Popovers](docs/development/popover.md).
- Every right-click or context menu renders `ContextMenu` from `@platform/ui/components/menu` with `items` of `{ key, labelKey, disabled?, tone? }`, never a hand-written `<button role="menuitem">` or a clickable `<li onClick>`. `onSelect` receives the item `key`; destructive rows use `tone: 'danger'` and call sites pass no colour. Documented in [Menus](docs/development/menu.md).
- Every settled status word (enabled, stale, failed, updating, off) renders `StatusPill` from `@platform/ui/components/status-pill` with a `tone` from the closed set and a `labelKey`, never a hand-written chip. One type size (11px), one tone set; the tone rides on the dot and the border, never on the word. Documented in [Status pills](docs/development/status-pill.md).
- Do not expose advanced configuration fields unless the user explicitly asks for them.

## Network Rules

- All outbound network calls must honor platform proxy settings.
- HTTP or HTTPS calls in main-process or product services must use `platform/network/platformFetch.ts` or a platform-owned wrapper.
- WebSocket calls in main-process or product services must use `platform/network/platformWebSocket.ts` or a platform-owned wrapper.
- Do not call external services directly from renderer code.
- Do not add raw external `fetch`, `axios`, `WebSocket`, `ws`, SSE, or similar transport clients in product code when a platform adapter exists.
- If a new outbound transport is needed, add a proxy-aware platform adapter first, then consume it from product code.

## Model Service Rules

- The model service uses the provider settings shape documented in `docs-private/10-development/platform-settings-and-model-service.md`.
- Version one visible provider configuration is API Key-only, plus enable switch, provider links, test button, model list, and default model selection.
- Provider protocol, base URL, Anthropic URL, and API version are internal preset data. Do not show them in the first-version UI.
- **Provider credentials**（模型供应商与 Web Search 供应商）：默认掩码显示；可按需展开，展开后可查看、可复制；不落日志。
- Connection readiness requires enabled provider, internal endpoint config, and API key.

## Verification

Run exactly one command before claiming implementation is complete:

```bash
pnpm verify
```

`verify` is the only definition of the checks: `verify:preflight` → `docs:check` → `check:file-size` → `check:danger-color` → `check:hex-color` → `check:undefined-token` → `check:font-weight` → `check:font-size-literals` → `check:body-prose` → `check:components-ownership` → `check:async-initial-state` → `check:state-content-ternary` → `check:role-switch` → `check:tab-role` → `check:notification-approval` → `typecheck` → `typecheck:products` → `test` → `check:test-budget` → `build` → `verify:postflight`,
stopping at the first failure. It is what CI runs. Do not restate the steps in a second list — to add one, edit
`package.json` (and the CI workflow only if the invocation changes) in the same change; a guard test
(`platform/desktop/main/verificationEntry.test.ts`) fails when `package.json`, `.github/workflows/ci.yml`, this
section and the private release gates drift apart.

**What a green run proves.** `verify:preflight` prints `verify-preflight head=<sha> dirty=<n> started_at=<ISO>
verdict=clean|polluted` before any check runs. On a dirty tree the run still proceeds, but its result is marked
*poisoned*: it tells you the code is not broken right now, not that a commit is green. When the result has to be
believed — closing an item, or any release gate — use `pnpm verify:sole`, which refuses to start on a dirty tree.
**Daily: one green `pnpm verify` is enough. Releasing: two consecutive green `verify:sole` runs on the same
commit**, with `head=<sha>`, `dirty=0`, file count and test count in the report.

**A run counts only if its start and end samples agree.** The preflight prints `head` and `dirty` before the
chain; a matching post-sample prints them after it. If either differs, the run is `invalid` — neither green nor
red, just concurrent edits — and it must be re-run. `verify:sole` guards the start line, not the whole race.

**Run scoped tests while you work, the full chain only when closing (user, 2026-11-04).** During active work —
every fix, every step of a feature — run only the suites that cover what you changed, plus the standalone
`typecheck` step. Do **not** start `pnpm verify` or `pnpm verify:sole` after each change: it takes seven minutes,
it is almost always red on another line's in-flight file, and the load it puts on the machine makes the
budget-based measurement tests fail for reasons that have nothing to do with your change. The full chain is for
closing an item, a release gate, or when the user asks for it — not for iterating.

**Who runs the chain; nobody else starts it.** The full chain is an exclusive shared resource: one runner owns it
for the seven minutes it takes, and only that runner's result may be quoted. Someone else's green is their
evidence, never yours. The runner announces a freeze before starting: until it ends, nobody writes a tracked
file, runs a generator, runs a heavy suite, or installs, because one written file voids the run and a loaded
machine fakes a red.

**Do not start or restart the app yourself (user, third time, 2026-11-03).** Not the repository dev window,
not a copy under `/tmp`, not an instance with its own userData directory, not one on a debug port. Building is not this: the build step writes `out/` and starts no process.

When a change needs a human eye, report it to Chief — what to look at, from which step, and what counts as
pass or fail — and the user looks at it himself. The only exception is a run the user approved for that
specific time.

## Testing (user, 2026-11-08)

- 一条用例的价值是**删掉它之后会不会有人静默改坏一个用户可见的行为**，不是覆盖率或条数。13k 用例全绿的那晚，推送整段断、记录被删、详情读不出。
- **必留**：契约/形状、能反向跑红的守卫、状态机/生命周期、错误路径、「某行为的唯一判据」。
  **可删**：整页挂载只看「画出来了」、重复断言同一行为、全 mock 只断言「调用了一次」。
  **必须改写**：计时器/sleep/量像素/真网络这类脆弱但有价值的，改成确定性；不许用「删掉」解决脆弱。
- **删一条用例前答三问**：失去哪个用户可见行为的判据？是不是某条契约/守卫的唯一判据？把实现改坏一处它红不红？答不上来不许删；删必须点名接管的更强用例，并写进提交说明或台账。
- **flaky 定义**：同一提交（`head` 相同、`dirty=0`）两次干净运行结果不一致。禁止「重跑一次绿了就算过」；同一提交第二次红按真错处理；计时/顺序型必须改成确定性，`vitest` 不许开 `retry`；CI 是证据，本机绿不是。
- **预算挂在门禁上（已落地；初值待定）**：计划新增 `check:test-budget` 进 `verify`（`test` 之后），上限为全量 ≤ 6 分钟、单文件 ≤ 15 秒、单条 ≤ 2 秒（`functional` 池）；**初值是当前基线、棘轮只降不升**——一出生的红门禁只会被放宽或被绕过。超了先划 slow lane，再拆分或改写法，**不许放宽数字**。**现状（2026-11-09）：脚本与 `verify` 那一步已落地（`scripts/check-test-budget.mts`，读 `test` 写下的 `.vitest-report.json`，只比记录的耗时合计、不看墙钟）；基线文件在初值落地前是 `status: "pending"`，那一轮只打印提示、不产生红。**
- **端到端只补四条、全部不走 UI**（真服务 + 真 SQLite，不挂 `AppShell`、不 mock IPC）：提交→投递→回执落库、记录写入→加载→保存→再加载、详情对新增字段的兼容（外加键集对齐守卫）、推送断线的四类诊断。每条 ≤ 20 秒、合计 ≤ 60 秒。
- 详细分类表、删除流程、端到端清单与预算数字见 [Testing Strategy](./docs-private/10-development/testing-strategy.md)；同一事实只在那里写一份，这里只指路。

## Commits

- After a phase, bug fix, or scoped change passes verification, create a
  non-interactive commit before reporting that work as complete.
- Do not mix unrelated in-progress work into that commit. Stage only the
  accepted scope, preserve other dirty worktree changes, and do not amend an
  existing commit unless explicitly requested.
- Report the commit hash together with the verification evidence. Passing tests
  without the commit means the work is verified but not recorded.
- Keep one semantic change per commit. If a change touches more than ~20 files,
  commit it in stages that each build and test green.

### Pre-commit check

- Installed once per machine: `git config core.hooksPath .githooks`. The hook materialises **the tree this
  commit will actually contain** (`git checkout-index -a --prefix=<tmp>/`, which reads the temporary index git
  prepares for `git commit -- <paths>`) and typechecks *that*, plus the four component guards. Typechecking the
  worktree was not enough: `git commit -- <path>` commits a tree that differs from the working directory, so a
  caller could enter the commit while the module it calls stayed behind in the worktree — and the compiler
  would read the worktree copy and pass. Measured cost: **~11 s for a scripts-only commit** (guards ~5.5 s,
  generator ~3 s, the rest is `tsc`). The 2026-11-10 incident replay — one product file plus its seven
  callers — costs **30.7 s red / 27.7 s green**, and that is the product file itself: the same program
  without the callers already takes 25.4 s, versus 22.9 s with them, so the callers are within noise. It
  never runs `verify` or the test suite, and it gives up rather than block when the budget runs out.
- **It also refuses to land a file this commit pushes past its size limit** (2026-11-28: the same path for the
  third time — `newsSentimentStore.ts` 502, `CryptoIntelligenceDashboard.tsx` 490→492,
  `capitalConditionsModel.ts` 531 all reached HEAD, and only a full gate or the close-out run found them). The
  step checks **only this commit's paths**, by running `scripts/check-file-size.mjs` itself in
  `FILE_SIZE_PATHS` mode — same rules, same baseline, nothing re-implemented in the hook. It reads the baseline
  **from the commit tree**, so the documented way to accept growth (raising
  `scripts/file-size-baseline.json` in the same commit) still passes. **No conclusion means no pass** (2026-12-08:
  `platform/product-registry/validate.ts` went 496 → 536 into HEAD while the rule itself was correct — it slipped
  through the "over budget, skip" and "could not run" branches, each of which printed one line and let the commit
  through). A timeout, a killed process, a spawn failure or any exit code other than 0/1 now **blocks**, with
  `SKIP_PRE_COMMIT=1` as the only way past. The budget is 10 s as a backstop only: the step measured 76 ms for 400
  files. The verdict lives in `scripts/pre-commit-file-size.mts` so it can be tested; the hook never re-implements
  a rule.
- **The same rule covers the whole hook: a step that structurally cannot run blocks.** When the commit's path list
  cannot be read, the commit tree cannot be materialised, the generated registry cannot be produced, or
  `products/generated/shellRegistry.ts` is still missing afterwards, the hook **exits 1** with a message naming what
  was not checked and the explicit way past (`SKIP_PRE_COMMIT=1`) — it no longer prints one line and lets the commit
  through (`scripts/pre-commit-not-checked.mts`). Budget timeouts are deliberately excluded: `tsc` running long means
  a busy machine, not a missing check, and blocking on that would stop every commit under load.
- **`git add -N` needs no special case, contrary to what this file used to say.** Measured 2026-12-08 on all three
  shapes: a bare `git commit` does **not** carry an intent-to-add path at all (it stays registered); `git commit -a`
  and `git commit -- <that path>` put its content into the index first, so `git diff --cached` sees it and both the
  size check and `tsc` already check it. Unioning those paths in would only let another session's registration block
  your commit — the thing this hook deliberately avoids.
- **The hook picks its own node and blocks when a check cannot run** (2026-12-10). The guard step spawned
  `node_modules/.bin/vitest`, whose shim is `#!/usr/bin/env node`, so it ran on whatever node the committer's PATH
  had — here v19.6.0 while `engines`/`.nvmrc` require 22. vitest died on startup, its output named none of the
  commit's files, and the attribution rule read that as "someone else's red": the whole guard step was skipped and
  the commit went through. The hook now reads the version floor **from the repository declaration**
  (`engines.node`, then `.nvmrc`), prefers the declared major, puts the chosen node first on `PATH` for every child
  (vitest, tsx, tsc), and **blocks** when no satisfying node exists. It also requires vitest's own JSON report to
  prove the guards actually ran: no report = the runner never started, no executed tests = a guard path is wrong
  (both block). A wrong path in `GUARDS` used to be treated as a filter — the other guards ran, the exit code was
  0, and that guard silently vanished from the check; every path is now checked for existence first.
  **Corollary worth remembering: hook scripts run from the worktree, not from HEAD — a broken edit to
  `scripts/pre-commit.mts` blocks every committer immediately.** Land whatever runs first.
- **The platform-boundary guard runs in the hook too** (2026-12-09). `productBoundary.test.ts` joined the `GUARDS`
  list: `platform/**` and `apps/desktop-shell/src/**` may not name a product id or import product code outside the
  generated registry. Like every guard in that list it **scans the whole tree**, not this commit's paths — that is
  the point: a violation another session shipped in a file you never touched still shows up. Attribution is
  unchanged, so a pre-existing offender in HEAD does not block your commit; the excerpt now also prints the lines
  that name **your** files, because "it matched your commit" without saying which line is how people end up using
  `SKIP_PRE_COMMIT=1`. Cost: guards step 5.0 s → 5.7 s.
- **Callers are in scope (reverse dependencies).** Listing only the commit's own files made `tsc` follow
  imports *forward*, so a caller was never in the program: B4 added a required `health` group to
  `ProviderDetail`'s props, the settings page was updated, the dashboard drawer
  (`DashboardPanelDrawer.tsx:164`) was not, and TS2741 reached the branch with the hook green. The hook now
  finds, for each committed code file, the files that import it (`scripts/pre-commit-callers.mts`): one layer
  only, up to a cap (over the cap it reports how many callers were left out), and `index.ts(x)` is excluded
  because a `./dir` import cannot be reversed from a file name. Those callers join the same program, and an
  error landing on one of them **blocks** and is labelled as a caller that did not follow.

  - **A path mentioned in a comment is not a caller.** Only `import` / `export … from` / `require(…)` /
    dynamic `import(…)` lines count. Measured: a comment in `mergeShellNavigation.test.ts` naming
    `scripts/pre-commit.mts` pulled that file's import graph into the program and took one scripts-only
    commit from 12.4 s to 28 s.

- **Unstaged changes on the files being committed are reported, not blocked.** `git commit -- <path>` commits
  the *worktree* content of that path, not the index, so an in-flight hunk from another line inside the same
  file ships with it (happened 2026-11-10). The hook compares `git diff --name-only` against the commit set
  and names the files (`scripts/pre-commit-unstaged.mts`). Warning only, exit code stays 0: `git add -p` is a
  legitimate way to stage part of a file, and a check that stops normal commits gets switched off — which is
  worse than the risk it covers.
- Skip one commit with `SKIP_PRE_COMMIT=1 git commit …` (emergency only), then run `pnpm typecheck` yourself.
- It covers only what a scoped test run cannot see. It is not a substitute for `pnpm typecheck`, and never for
  the runner's full gate.
- **A commit that changes an import or an export must carry both sides.** `git commit -- <path>` will happily
  commit half a chain: with the callee still dirty in the worktree, the hook now blocks it, but the rule is to
  never create it in the first place. This is the one shape where a commit looks clean and is not.

### Committing without a shared index

Several sessions share one checkout and one index. Anyone running a bare
`git commit` ships whatever another session staged, so name paths instead:
`git commit -m "<message>" -- <path> [<path>…]`. Several traps come with it, each
found by hitting it:

- **A new file is not a known path.** `git commit -- <new-file>` fails with
  "pathspec did not match any file(s) known to git". Run `git add -N <new-file>`
  first: it registers the path without staging content, and a bare `git commit`
  by someone else then **leaves it out** rather than shipping an empty file
  (measured 2026-12-08; the hook needs no special case for it — see the size-check bullet above).
- **`git add -N` does not survive someone else's commit.** The registration lives in the shared index,
  so another session's commit wipes it and the path is unknown again ("pathspec did not match"). Keep
  `add -N` and `commit` in one command chain, and retry that chain while `.git/index.lock` exists —
  never delete the lock, it belongs to a live commit. Same for a message file under `/tmp`: pass the
  message on stdin (`git commit -F - -- <path>`) so nothing outside the chain can be cleared under you.
- **Options go before `--`.** Everything after it is a path, so
  `git commit -- <path> -F -` fails; write `git commit -F - -- <path>`.
- **Only paths are committed, not hunks.** Two unrelated changes in one file
  still land together; read `git diff --stat -- <path>` before committing and
  stop when the size does not match what you meant to change.
- **A file move needs both sides in one commit.** After `git mv`, the old path must show up as `D` in
  `git status`, and the commit must name both paths (`git commit -F - -- <new> <old>`). Naming only the
  new path leaves the deletion behind and HEAD then holds two files with the same name — and an
  import-direction guard stays green on both, because neither copy imports the other. Verify the
  result, not your memory: `git ls-tree -r --name-only HEAD | grep -c '<file>'` must be `1`. The same
  holds when a rename or a split deletes the old file.
- **Never rewrite a shared text table wholesale.** A generated or entirely regenerated `productText.ts` /
  `platformText.ts` write silently drops another session's freshly added keys (it happened today: two keys
  vanished, were re-added, and only a `grep` after writing caught it). Add keys by precise insertion, never by
  reassembling the file, and `grep` for your key immediately before committing.
- **Check the index, not just the status.** `git diff --cached --name-only`
  lists staged content; `git status --porcelain | grep -E '^ A'` lists paths
  another session registered with `git add -N`, which the first command misses.
- **A shared file is committed only by its owner.** `configDrawer.css` and
  `ConfigSettingsDrawer.tsx` belong to the front-end line; `productText.ts` /
  `platformText.ts` are shared copy tables; each baseline JSON belongs to its
  owner after the per-owner split. Another line that needs a change there hands
  the edit to the owner or waits for the owner to land it — it does not commit
  the file itself. Reading `git diff -- <path>` before committing relies on
  discipline, and it has failed twice (a baseline JSON, then a `configDrawer.css`
  hunk): a rule that depends on attentiveness is a structural problem, not a
  personal one. When you must touch a shared copy table, insert only your own keys
  and commit immediately, in the same chain.

After committing, read that commit's own diff: every verb in the subject should
match a line in it. When it does not, fix the subject — a message that describes
work the commit does not contain makes the commit unrevertable.

**Do not verify with `git show --stat HEAD`.** Other sessions commit into the
same branch, so `HEAD` may already be someone else's commit by the time you read
it, and their files will look like yours. Capture your own hash in the same
command chain and read that:

```bash
H=$(git commit -F - -- <path…> >/dev/null && git rev-parse --short HEAD)
git show --stat "$H"
```

## Releases And Tags

- A release is one version bump, one green gate, one annotated `v*` tag pushed from `main`. Details and
  the file list live in `docs-private/10-development/release-process.md` (private; not published).
- Bump with `pnpm release:bump <version>` — **one command rewrites every file a release needs changed**:
  `package.json`, `products/crypto/product.manifest.ts`, `README.md`, `README.zh-CN.md`,
  `docs/reference/status-and-limitations.md` and its `.zh-CN` counterpart, and the bug report form's
  version placeholder (nine occurrences in seven files). It fails when a pattern no longer matches, so a
  renamed sentence cannot silently desync a tag.
  Never hand-edit a subset.
- The command does **not** commit or tag. After it: gate, commit the bump, then tag from `main`
  (`git tag -a vX.Y.Z -m "MacroBay X.Y.Z (alpha)" && git push origin vX.Y.Z`).
- Gate before tagging: `pnpm verify` (the single definition of the checks; see [Verification](#verification)).
- **The Release page body is written by hand on the Release page** (user, 2026-11-10). The publish job
  creates the release with an empty body and, on a re-run of the same tag, replaces the assets only —
  it never overwrites the body. The app's About page renders the published body, so to fix a sentence
  edit the Release page; never move the tag.
- **Run `pnpm release:preflight vX.Y.Z --online` before creating the tag, and read its output.** It refuses
  to pass when the tag name disagrees with `package.json`, the release notes are missing, the working tree
  has tracked changes, **HEAD is not exactly `origin/main`**, the branch is not `main`, the tag already
  points elsewhere, or that commit's CI is not green. 0.4.0 was tagged from a checkout five commits behind
  with one stale local commit; the tag pointed at a tree that still said 0.3.1 and only the release job's
  own version check caught it, after the build had started. Never tag from a working copy you have not
  compared with `origin/main` in this same turn.
- Never delete or move a published tag; repository rules reject it and the release would lose its
  provenance. Fix forward with the next patch version.
- The tag is the only packaging trigger. If a job fails, re-run the same tag from Actions — do not
  re-tag the commit.
- Release steps on Windows run under PowerShell: pass values through Actions expressions
  (`${{ env.BUILD_REF }}`), never `"$VAR"`.

## 基础规范（必读，违反即返工）

**每条都对应一次真实事故，修复成本远高于开工时遵守。完整版见 skill `macrobay-basics`。**

1. **存储版本 bump 不许藏数据、更不许删表。** 读侧接受「最低支持版本..当前」，只拒未来版本；旧版本原地迁移（单事务、幂等），禁止 `drop table`；每次 bump 同笔补一条「读上一版写的行」的回归。
2. **「缺少」与「读不到」永远两种状态。** 读失败 = 错误态 + 重试；确实为空 = 空态。不许一个空数组表示两者，不许把读不到画成健康。
3. **可见文案零字面量**，`aria-label` 亦然（键 + 解析器，不许拼硬编码给读屏）。
4. **时刻走统一格式化**：不许手拼 `YYYY/M/D`；分组已表达日期时行内只留时间；同一行只出现一次时间；读者可见用设置时区、记账用 UTC。
5. **不假点击、不假控件**：行容器不是按钮（只有一个结果→保留整行可点并补可访问名与选中态；行内有独立按钮→整行改非交互）；图标按钮一律 `IconButton`（尺寸闭集、可访问名必填、危险用 `tone="danger"` 且静止可见）；用不了组件就登记「组件表达不了」并写清换它会怎样。
6. **守卫不许假绿**：断在「使用处」而非「出现过」（`toContain(标识符)` 会被 import 行满足）；不许把两个文件拼成一个字符串再匹配；新守卫必须先红一次。**断言「某条 CSS 规则不存在 / 命中 0」只是棘轮，不是行为红证**——要证行为，就把那一层去掉跑一次，量\*\*计算值\*\*（无头浏览器量左缘/尺寸），否则别在台账写「行为已红证」。
7. **AI 输出只查事实与结构**：数值是否有快照出处、形状是否合规；不许句式正则、词表白名单。
8. **共享文件不许捎带别人的改动**：提交前 `git status --porcelain -- <path>` → `git diff -- <path>` 逐条读 → 有别人的 hunk 就拆。「内容对」不是理由。
9. **删数据/改历史前先证明可恢复**：迁移前备份、删除留审计、一次性脚本幂等且只插入不更新、写后对账行数。
10. **提交说明必须与 diff 相符**：写「只动测试」就不许碰生产代码；写「文案/CSS/布局 0 改动」就必须真 0 改动，按住 antd 默认值要逐项列出（`padding`/`display`/`line-height`/`height`）。

**收工证据（缺一不算完成）**：① `tsc -p tsconfig.products.json` 里该文件 0 条；② 该文件用例连跑两次结果一致；③ 新守卫/新用例先红后绿的原始输出；④ 界面改动给改前/改后 DOM 或截图对比，**且必须有界面设计的视觉签字**——用例绿不算界面做完。

## UI 规范（动界面之前必读）

**`docs/ui-rules.md`（中文 `docs/ui-rules.zh-CN.md`）是唯一出处，人手一份，改界面之前先读。** 它包含：

- **一页速查表 13 条**：场景 → 必须用 → 禁止写法 → 判据（门禁名或「人看」）；
- **字号 / 行高 / 字重档**（`--font-body` / `--font-meta` / `--font-section` 与对应 `--line-*`；字重只有 400/500/600/650 四档）；
- **间距主档 4/6/8/10/12/16**（非主档新增即不合格）；
- **颜色 token 与三道门禁各自「挡什么、不挡什么」**；
- **禁止清单 7 条**（手写 `<button>`、非档位字重、硬写 px 字号、手写 `role="switch"`、自绘 `role="tab"`、手拼 `YYYY/M/D`、同一行重复同一事实）——可整段贴进提交说明。

**三条硬要求**：① 界面改动**必须界面设计签字**才算完，用例绿不算；② 列表 / 表格 / 可折叠区必须用**真实数据量**验证（两三条夹具看着正常、41 条就裁掉，今天出现过两次）；③ 该用组件就用组件（`Collapse`、`Tabs`、`IconButton`、`ContextMenu`、`StateView`…），**用不了就登记「组件表达不了」并写清换它会怎样**，禁止自绘一套长得像的。

**「和规范对过一遍」的判据（2026-11-09 用户第三次追问字号后定）**：动字号 / 字重 / 行高 / 间距的提交，提交说明里必须贴一行对照——**`文件:行` → 改前值 → 改后值，并写明它属于哪一档**（引 `ui-rules` 那张表）。贴不出这一行，就等于没对过规范，界面设计不签字、不算完。文档写过不算，用例绿也不算。
