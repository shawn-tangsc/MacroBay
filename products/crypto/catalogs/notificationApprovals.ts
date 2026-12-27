import type { NotificationEventPolicyEntry } from '@platform/notifications/contracts/notificationEventCatalog'

/** 签署人（情报模块产品经理）。改档位只能由签署人改，签名哈希守卫会拦。 */
export const SIGNED_BY = '情报模块产品经理' as const
/** 签署日期。 */
export const SIGNED_AT = '2026-12-27' as const
/** 对 `canonicalApprovalText({ formatVersion: 1, signedBy: SIGNED_BY, signedAt: SIGNED_AT, events })` 的 sha256（UTF-8 字节）。 */
export const SIGNATURE = 'sha256:022f03e51535cbed6afdff6c692c71e755993abe1b1000b88a53264f7fff1307' as const

/**
 * **签署记录（2026-12-13，补签）**：上一份签名停在 2026-12-02（`da35aa88a` 舆情撤强度分档那次），
 * 之后有三次**只加档、未补签**，签名守卫因此一直是红的——这正是它要挡的「值漂了没人知道」：
 *
 * - `af8902f67` 加 `calendar.interpretation`（日历解读出稿）；
 * - `71ef1039c` 加 `calendar.value-filled`（日历补值）；
 * - `22ed225d4` 加 `group-self-test.result`（群自测结论）。
 *
 * 本次按**现行值**整体重签，值一个未改；补记这三行只为让「谁批的、什么时候进来的」可查。
 *
 * **用户确认（2026-12-13，用户本人在群里明确同意）**：上述三条——`calendar.interpretation`（日历解读出稿）、
 * `calendar.value-filled`（日历补值）、`group-self-test.result`（群自测结论）——**均经用户同意**。
 * 确认人是用户本人，确认日期 2026-12-13；签署人据此事后补记，不因此改动任何档位。
 * 若将来其中任何一条被用户撤回，另开一笔撤销（连批准文件与签署表一起改），不动这条记录。
 *
 * **纪律（治本，2026-12-13 用户确认后写死）**：批准表**只有签署人能改**。别的线要加事件，**只许报给签署人**
 * （说明事件 id、申请哪些档、读者可见的行为），由签署人同笔加行并重签；**不许自己把行上进去**——那会让签名
 * 从「闸」退化成「事后记录」，而且下一笔会以「反正补签就行」继续绕。绕过签名自己加行按「闸门被绕」处理，
 * 补签不算完。改过档位的线，在合并前先跑一次签名守卫，别等下一笔才发现它一直在空转。
 *
 * **签署记录（2026-12-13，新增一条）**：`market-state.regime-changed`（环境档变了）——申请侧只要
 * `channel`，批 `center` + `channel`（手机），不批桌面、不穿透免打扰、不写 `dailyLimit`；依据是
 * 用户 2026-12-12 在群里明确同意「轻通知与重分析都推手机」。值由签署人落，不是别人代加后再补签。
 *
 * **签署记录（2026-12-26，新增一条）**：`market-open.verdict.ready`（酉鸡 08:00 开盘定调）——
 * 产品口径 §17.4（2026-12-26）定它为该档的独立通知事件、默认开、可单独关、失败不推。
 * 申请侧只要 `channel`；签署人批 **`center` + `channel`（手机）**，不批桌面 / toast、
 * 不穿免打扰。`category='completed'` 不是可省 `center` 的提醒类，`center` 必在（平台装配期会拒
 * 省掉它的表）；一条 `(recordId, version)` 至多一条。值由签署人落，不是别人代加后再补签。
 *
 * **签署记录（2026-12-26，新增两条）**：`market-open.verdict.invalidated`（判断失效）与
 * `market-open.intraday.alert`（盘中异动）——产品口径 §17.4 / §18.5（2026-12-26）定两者各自
 * 独立事件、默认开、可单独关、失败不推；都只批 **`center` + `channel`（手机）**，不批桌面 / toast、
 * 不穿免打扰。`category='reminder'` 虽可按平台规则省 `center`，但这两条是读者要留痕的判断事实，
 * 批准表仍显式含 `center`（中心恒在，不可关）。判断失效一条判断至多一条；盘中异动一次成功复判
 * 至多一条。值由签署人落，不是别人代加后再补签。
 *
 * **签署记录（2026-12-27，新增一条）**：`market-intelligence.we-media.candidate-high-score`（高分素材/观点候选）——
 * 用户 2026-12-27 07:5x「巳蛇这里，如果发现了高分素材或者观点，请推送到我手机上」；PRD v75 §2.55/A136、
 * 架构 §9.48.3 定它为该档的独立通知事件、以候选 id 去重（同候选只推一次）、默认开、可单独关、失败不推。
 * 申请侧只要 `channel`；签署人批 **`center` + `channel`（手机）**，不批桌面 / toast、不穿免打扰。
 * `category='completed'` 不是可省 `center` 的提醒类，`center` 必在（平台装配期会拒省掉它的表）；
 * 一条 `candidate-high-score:{candidateId}` 至多一条。值由签署人落，不是别人代加后再补签。
 */

/**
 * **撤销记录（2026-12-14，Chief 2026-12-14 的删除清单）**：`group-self-test.result`（群自测结论）
 * 随「测试群能力」整条旧链一起退役——按钮、runner、sink、IPC、文案、事件声明全删；没有生产者的
 * 批准行就是签名表里的孤儿，两侧比对守卫会一直红。撤的只是这一条事件，其它任何一条档位未动。
 * 签署人复核如觉不妥，另开一笔恢复，不靠改这一笔。
 *
 * **撤销记录（2026-12-13，签署人）**：`market-intelligence.market-state.relative-strength`
 * （相对强弱换人的手机推送）已由市场状态线在 `105355fc4` 撤除声明与文案——手机档不再要这条，
 * 图上交叉标记照留。批准行随之撤销：**留着就是签名表里的孤儿**，两侧比对守卫会一直红。
 * 撤销的只是这一条事件，其它任何一条的档位未动；日后要恢复，走「新增事件」的老路，不靠改这一笔。
 */

/**
 * 情报模块**签署过的批准值**（与「申请」分开的两份数据之一）。
 *
 * 为什么单独成文件、不与 `notificationEvent` 的声明写在一处：声明里的 `requestedDisruptionLevels` 是**申请**，
 * 这里是**批准**。写进同一个对象，装配时 `requested ⊆ approved` 就变成自己跟自己比、恒真，于是
 * 「还没批」这个合法状态消失、未批事件会被当成已批放行（产品经理 2026-11-08 的结构性反对，架构师采纳）。
 *
 * **签署记录（2026-11-08）**：10 条值与产品签署表逐字一致；其中 `briefing.ready` 为 `center + channel + desktop`（**2026-11-06 用户拍板加桌面档，本行 2026-11-08 补记**——桌面批、提示不批）。
 *
 * **值一个不改**：谁签的还是谁签，这里只是把原来内联在 `product.manifest.ts` 里的 10 行搬到独立文件，
 * 让「申请」与「批准」在文件层面也分得开。签名与哈希守卫等架构师给规范化规则（本文件暂时无语义签名）。
 */
export const MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS: Readonly<
  Record<string, NotificationEventPolicyEntry>
> = Object.freeze({
  'market-intelligence.briefing.failed': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.briefing.ready': { approvedDisruptionLevels: ['center', 'channel', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.signal.triggered': { approvedDisruptionLevels: ['center', 'toast', 'channel'], approvedBypassQuietHours: false },
  'market-intelligence.macro.event-landed': { approvedDisruptionLevels: ['center', 'toast', 'channel'], approvedBypassQuietHours: false, surfaceGroup: 'calendar-events' },
  'market-intelligence.calendar.event-upcoming': { approvedDisruptionLevels: ['center', 'toast', 'channel'], approvedBypassQuietHours: false, surfaceGroup: 'calendar-events' },
  // 发布解读出稿：与播报同一组（日历事件），同样不穿透免打扰。
  'market-intelligence.calendar.interpretation': { approvedDisruptionLevels: ['center', 'toast', 'channel'], approvedBypassQuietHours: false, surfaceGroup: 'calendar-events' },
  'market-intelligence.calendar.value-filled': { approvedDisruptionLevels: ['center', 'toast', 'channel'], approvedBypassQuietHours: false, surfaceGroup: 'calendar-events' },
  /**
   * 刷新失败（2026-11-11 用户「失败了，要通知」；同日产品经理签署）。
   *
   * **档位**：只批 `center` + `desktop`——**不批手机**（后台维护事件，读者当场做不了事；持续性失败由
   * `source.consecutive-failed` 那条负责，一条事件只干一件事），也不批免打扰穿透（凌晨打断没有收益）。
   *
   * **去重键与本文一致**：`calendar-refresh:{providerId}:{date}:{generation}`
   * （声明在 `product.manifest.ts` 的同名事件上；`date` 按读者时区，`generation` 见下）。
   *
   * 三条写死在这里，免得后来人把它们当实现细节改掉：
   *
   * 1. **`generation` 数的是「这一次故障」**：不是「这天第几次失败」，也不是「第几次成功」；
   *    **一次成功即换代**。它不重试次数、不涨阈值，只用来把「同一个状况」与「恢复之后的又一次」分开。
   * 2. **已知边界**：`generation` 是进程内状态，**重启归零**。最坏情况是同一天的第二条被并进第一条，
   *    **只会少报，不会多报**。这是已知取舍：要修成持久化得动存储，属另一件事——**别当 bug 顺手改**。
   * 3. **读者能看到的样子**：同一来源同一天的多条失败会合并成一条提醒（同一条提醒里的次数会累加）。
   */
  'market-intelligence.calendar.refresh-failed': { approvedDisruptionLevels: ['center', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.source.consecutive-failed': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.source.stale': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  /**
   * 品种被供应商永久拒绝（套餐不含 / 品种下架）。用户 2026-11-16 原话「出现这种情况，还要通知出来」：
   * 批准 `center` + `toast` + `desktop`，与同组的另两条来源事件同档；不批免打扰穿透——它是
   * 24 小时一条的常驻状况，不是必须叫醒人的事。
   */
  'market-intelligence.source.symbol-not-supported': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  'market-intelligence.timezone.invalid': { approvedDisruptionLevels: ['center', 'toast', 'desktop'], approvedBypassQuietHours: false },
  /**
   * 一条非低重要性的舆情刚入库（R40，用户 2026-11-18）。
   *
   * **只批桌面**：不进中心、不进手机、不穿免打扰。桌面会打断人，读者设了免打扰就是不想被打断，
   * 这条最该尊重；手机那一条（旧的「舆情提醒」）已随评分侧推送链整条退役，此后再没有同型的第二条。
   */
  'market-intelligence.news.item-arrived': { approvedDisruptionLevels: ['desktop'], approvedBypassQuietHours: false },
  'market-intelligence.analysis.conclusion': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
  /**
   * 「生成帖子」新线的结果（签署人 2026-12-13 签，**先声明后签的一笔**）。
   *
   * **批 `center` + `channel`**：读者点了「生成帖子」，稿子生成完要在手机上看到稿本身；
   * 中心留痕同给。**不批桌面、不批 `toast`、不穿免打扰**——它与自测结论同类，是读者自己按出来的
   * 一次结果，不是失败告警。
   *
   * 三条边界（用户 2026-12-13 在群里明确要求，写死在这里）：
   * 1. **「生成完成」就是它的推送时刻**：这条线只生成、不真发（没有发布工具），所以不存在「发给读者的
   *    那一刻」；将来真接发布时，另开一笔加事件，**不许把这条的含义改掉**。
   * 2. **失败必推**：卡在谁、第几棒、理由，一句话说清；推送失败只记「未送达」，**不算任务失败**。
   * 3. **拒稿是结论不是失败**：推 `已结论：不继续 · 理由`，措辞不按失败写。
   *
   * 文案硬约束（2026-12-13 起正式）：标题不带测试标记；正文由业务线拼好（成功＝「结论：…」+帖子本身，
   * 失败＝卡在谁第几棒），这一格只原样承接；手机上看不到任何内部标识（itemId、requestKey、短号不上手机）。
   */
  'market-intelligence.post-generation.result': { approvedDisruptionLevels: ['center', 'channel'], approvedBypassQuietHours: false },
  /**
   * **撤销记录（2026-12-15，Chief 裁，签署人复核）**：`market-intelligence.post-generation.clarification`
   * 于 2026-12-13（3ae077952）签入——批准、去重键、两语文案齐，但全仓没有任何提交点，
   * 且「意图不明→问读者」这条链本身没有实现。0.5.0 封版不保留「签了但没实现」的事件：
   * 声明、批准行、事件 id、两语文案一并退役（先例 5b77fe1eb 舆情提醒）。将来真做这条链时，
   * 事件与文案一起重新加回来，不靠改本行恢复。
   */
  /**
   * 分析没跑成（2026-11-18 产品经理签署）。
   *
   * **只批中心**：不进桌面、不进手机、不穿免打扰。理由：手动失败读者就在应用里等，中心那条够用；
   * 自动失败是链路问题（连续 3 次或 2 小时零成功才发），凌晨把读者叫起来没有收益。
   */
  'market-intelligence.analysis.failed': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false },
  /**
   * R42：ETF 资金流有新数据点或被修订。用户 2026-11-18 要「应用内弹框」。
   *
   * **只批弹框 + 桌面**（2026-11-18 08:23 用户改口径「失败才进中心」后产品重签）：数据更新不进中心，
   * 弹框给正在看的人、桌面给没在看的人，两边各一次不是重复。**不进手机**（用户同批确认）。
   * 免打扰不穿透（时段内桌面与弹框都不出声；这条没有中心那一份，所以时段内读者什么也收不到）。
   * 代价写在 PRD 里：错过这一次就没有别处能回看「什么时候变的、从多少改到多少」。
   */
  'market-intelligence.capital-flow.etf-updated': { approvedDisruptionLevels: ['popup', 'desktop'], approvedBypassQuietHours: false },
  /**
   * 同上，档位一致。
   *
   * 去重**不是** 24 小时窗口：`occurrence` + 键里带**读者日**（`capital-flow-stablecoin-update:{day}`），
   * 所以是「读者日一天一条」——同一天再多变化只提醒第一条，第二天有新变化会再提醒。
   * （撤 center 的前提就是 `occurrence`：`condition` 一律不许省中心，平台装配期会拒。）
   */
  'market-intelligence.capital-flow.stablecoin-updated': { approvedDisruptionLevels: ['popup', 'desktop'], approvedBypassQuietHours: false },
  /**
   * 市场状态：一条腿读不到 / 后来又恢复（判据 `45d7bc9a4`）。产品经理 2026-11-30 签。
   *
   * **只批 `center`，不批手机**：它说的是「我们没读到这条腿」，不是市场出了事；读者在卡上就能看见
   * 那条线为什么暂时不判，手机档留给「出了份分析」和「要你动手」两类。
   * 条数不设上限（用户 2026-12-13「不要有任何额度」）：重复由「腿 + 状态 + 起点」那条键挡，
   * 不靠每日条数——真抖起来说明判据在抖，该修判据。
   *
   * 声明侧申请是空数组（`center` 是默认面，不写进申请），两边不打架。
   */
  'market-intelligence.market-state.leg-status': {
    approvedDisruptionLevels: ['center'],
    approvedBypassQuietHours: false
  },
  /**
   * 市场状态：**环境档变了**（需求稿 183 / 技术方案 184）。签署人 2026-12-13 签。
   *
   * **批 `center` + `channel`（手机）**：读者做日内交易，环境一变要他当场知道——这正是这一批之所以存在
   * 的理由；口头依据是用户 2026-12-12 同意「轻通知与重分析都推手机」。**不批桌面**：桌面只留给
   * 失败／需修正／系统状态。也不批免打扰穿透。
   *
   * 噪声靠机制而不是靠限额：只在**确认拍**报（T 拍变化只落 pending，T+1 仍在新档才发）、同一档里来回不算、
   * 同一事件只报一次。所以声明侧**不写 `dailyLimit`**（缺省不限），这里也不额外收紧。
   */
  'market-intelligence.market-state.regime-changed': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 热点榜新上榜话题整批推手机（用户 2026-12-24：「以后有新的热点，抓到，给我一批都推到手机上」）。
   *
   * **批 `center` + `channel`（手机）**：手机推送 + 中心留痕；不批桌面/toast、不穿免打扰。
   * 依据：产品终稿 r53 03 §十七、架构裁定 r56 §12；Chief 2026-12-24 派平台设置线落表。
   * 去重键由声明侧定：`square-hot-topics:new:{batchKey}`（一批一条，同批重试合并）。
   */
  'market-intelligence.square-hot-topics.new-topics': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * **事件交易（辰龙）五类通知（签署人 2026-12-24 签；技术契约 §5 / §10.3，docs-private `46d2b20`）**：
   * 日程结论、突发结论、止损触发、等确认触发、到期复盘。生产方 `event-trade`；声明在
   * `capabilities/event-trade/notifications/events.ts`（requested `toast` + `channel`）。
   *
   * **批 `center` + `toast` + `channel`（手机）**：用户 2026-12-24「这种重要结论都要实时推送到我的手机」——
   * 结论 / 止损 / 等确认 / 到期复盘都要读者当场知道；不批 `desktop`（沿用「桌面只留失败 / 系统状态」）、
   * 不穿免打扰（`approvedBypassQuietHours: false`）。五类各自独立开关、默认开；发布 / 命中 / 落库即发
   * （实时，发到所有已启用通道）；一条建议（recordId + version）每类至多一条。
   * **不推**：`pass`（不做）、背景事件、`lead` 线索、模型调用失败、形状 / 证据回问后无结论、执行不了
   * （`event_trade_execution_blocks`，不是建议）、`unavailable` 读不到——不走到通知，不另建事件；不复用
   * `analysis.conclusion`。
   *
   * 文案键由 `notificationEvent(id, …)` 机械生成（title / body / reason），两语在
   * `desktop/shared/i18n/text/notifications.ts`；只用已本地化参数（eventName / instrument /
   * directionProbability / conditionIndex），不把 action / confidence / outcome 原始枚举印给读者。
   */
  'market-intelligence.event-trade.scheduled-conclusion': {
    approvedDisruptionLevels: ['center', 'toast', 'channel'],
    approvedBypassQuietHours: false
  },
  'market-intelligence.event-trade.sudden-conclusion': {
    approvedDisruptionLevels: ['center', 'toast', 'channel'],
    approvedBypassQuietHours: false
  },
  'market-intelligence.event-trade.stop-triggered': {
    approvedDisruptionLevels: ['center', 'toast', 'channel'],
    approvedBypassQuietHours: false
  },
  'market-intelligence.event-trade.wait-triggered': {
    approvedDisruptionLevels: ['center', 'toast', 'channel'],
    approvedBypassQuietHours: false
  },
  'market-intelligence.event-trade.expiry-review': {
    approvedDisruptionLevels: ['center', 'toast', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 每日「申猴情报摘要」（r57 P1；用户 2026-12-25 已批准 r57 可见改动）。
   *
   * 每天 20:00 读者设置时区把过去 24 小时收口成一条通知：**通知中心 + 手机**（桌面/toast 不批）。
   * 不穿免打扰（`approvedBypassQuietHours: false`）；无动作、无链接；按读者时区日期幂等
   * （`monkey-daily-digest:{localDate}`）。声明侧：`category: 'reminder'`、`body: true`、
   * `requiresUserAction: false`、`dedupeUnit: 'occurrence'`、`requestedDisruptionLevels: ['center','channel']`。
   * 依据：r57 PRD §3.4/§3.6；Chief 2026-12-25 派平台设置线落表。
   */
  'market-intelligence.monkey.daily-digest': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 博主帖浏览增速达门槛（r55 §8.3.4，产品 2026-12-25 定稿）。
   *
   * **批 `center` + `channel`（手机）**：中心留痕 + 手机推送；不批桌面/toast、不穿免打扰。
   * 声明侧：`category: 'reminder'`、`body: true`、`requiresUserAction: false`、
   * `requestedDisruptionLevels: ['channel']`（中心恒在）、`dedupeKeyTemplate: 'x-bloggers:high-growth:{postId}'`、
   * `dedupeUnit: 'occurrence'`、`requestedBypassQuietHours: false`；无动作、无链接。
   * 阈值/窗口由情报能力按发布年龄分档判定，不进通知层；「推巳蛇」是内部唤醒，不新增通知事件。
   */
  'market-intelligence.x-bloggers.high-growth': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 高分素材/观点候选（用户 2026-12-27 07:5x「巳蛇这里，如果发现了高分素材或者观点，请推送到我手机上」；
   * PRD v75 §2.55/A136；架构 §9.48.3；签署人 2026-12-27 签）：首次初读 accept 入池且 fresh 总分 ≥85 的
   * 素材或观点，走现有手机通道推一次（含池别、总分、标题或首句、来源、真实一句为什么）。
   *
   * **批 `center` + `channel`（手机）**：中心留痕 + 手机推送；不批桌面/toast、不穿免打扰。
   * 申请侧 `requestedDisruptionLevels=['channel']`、`category='completed'`、`requiresUserAction=false`、
   * `bodyVariants=['material','view']`、`dedupeKeyTemplate='candidate-high-score:{candidateId}'`、
   * `dedupeUnit='occurrence'`、`requestedBypassQuietHours=false`；`center` 恒在（completed 类不可省）。
   * 同候选只推一次（重评/重判/再交分/旧池清理重判不重复）；低于 85 / reject / dropped 不推；
   * 旧候选不补推；推送失败只记日志、不改候选状态/分数、不重试不轮询、不阻断入池。
   */
  'market-intelligence.we-media.candidate-high-score': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 酉鸡 08:00 开盘定调（2026-12-26，Agent 框架申请，签署人签）：产品口径 §17.4 的独立事件，
   * 默认开、可单独关；读者在手机上要一眼看完整条定调，不打字等载入。
   *
   * **批 `center` + `channel`（手机）**：中心留痕 + 手机推送；不批桌面 / toast、不穿免打扰。
   * 申请侧 `requestedDisruptionLevels=['channel']`、`category='completed'`、
   * `requiresUserAction=false`、`dedupeUnit='occurrence'`、
   * `dedupeKeyTemplate='market-open:verdict:{recordId}:{version}'`、
   * `requestedBypassQuietHours=false`；`center` 为恒在落点（completed 类不可省）。
   * 发布成功才推；失败不推；一条版本至多一条。
   */
  'market-intelligence.market-open.verdict.ready': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 酉鸡「判断失效」（2026-12-26，Agent 框架申请，签署人签）：product §17.4 的独立事件，
   * 默认开、可单独关；只按已确认的 1 小时收盘 / 读数触发，盘中插针、未收线、未到点、读不到都不推；
   * 一条 `(recordId, version, instrument, horizon)` 至多一条；不改写原判断、不重推原定调。
   *
   * 批 `center` + `channel`（手机）；不批 desktop / toast、不穿免打扰。
   * 申请侧：`category='reminder'`、`requiresUserAction=false`、`dedupeUnit='occurrence'`、
   * `dedupeKeyTemplate='market-open:invalidation:{recordId}:{version}:{instrument}:{horizon}'`。
   */
  'market-intelligence.market-open.verdict.invalidated': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  },
  /**
   * 酉鸡「盘中异动」（2026-12-26，Agent 框架申请，签署人签）：product §18.5 的独立事件，
   * 默认开、可单独关；只在一次盘中复判成功发布后推一条（复判没出来 / 失败 / 被规则筛掉不推；
   * 命中失效只推判断失效，不混推）；一次复判合并多条异动 / 多只标的也只一条；不改原判断、不出新版。
   *
   * 批 `center` + `channel`（手机）；不批 desktop / toast、不穿免打扰。
   * 申请侧：`category='reminder'`、`requiresUserAction=false`、`dedupeUnit='occurrence'`、
   * `dedupeKeyTemplate='market-open:intraday:{recordId}:{version}:{reviewId}'`。
   */
  'market-intelligence.market-open.intraday.alert': {
    approvedDisruptionLevels: ['center', 'channel'],
    approvedBypassQuietHours: false
  }
})
