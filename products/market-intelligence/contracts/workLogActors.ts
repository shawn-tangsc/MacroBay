import { rabbitActorDeclaration } from './workLogActorsRabbit'
import { chiefActorKey, type WorkLogActorDeclaration, type ZodiacActorKey } from './workLog'

/**
 * 十二只生肖的日志登记：**数据登记，零逻辑**（设计 §4.1，2026-12-09 群定）。
 *
 * 这张表回答四件事，缺一条就不算交（§4.1 原文）：
 * 1. 它会不会写行（`enabled`）——亥猪、午马是 `false`：状态条灰着，**没有任何写点**。
 *    灰是启用态，不是「日志里没有行」；一只启用了但今天没干活，不是灰（§6.2）。
 * 2. 它自己的 `payload_json` 长什么样（`payload.fields`）——**每只一套**，不是十二只共用一份。
 *    信封（`work_key`/`seq`/状态）是共享的，内容是各自的契约。
 * 3. 它在哪几个写点写行（`writePoints`）——编号与设计 §5 的 W1–W6 一一对应。
 * 4. 它故意不记什么（`explicitlyExcluded`）——缺这条的登记不算交：不写「不记什么」，
 *    下一个人就会把「没记」读成「没有」。
 *
 * 两处刻意的选择：
 * - **`titleKeys` 是具体键，不是句子**：行标题只存键与参数（可见文案零字面量）；键在
 *   `desktop/shared/i18n/text/pages/workLog.ts` 两语各一份，由守卫 `workLogActors.test.ts`
 *   对平（声明了却不译、译了却没人声明，两边都红）。
 * - **`whenMissing` 是四态里的一个词**（`empty` / `unavailable` / `not-in-window` / `not-applicable`）：
 *   这一格缺席时读侧落哪个词。`available` 是「在」，不属于缺席，所以不在这里。
 *
 * 巳蛇是唯一「启用但没有写点」的一只：发帖台还没有后端（§4.2），S1 不替它编写点；
 * 它的字段与标题键先登记好，等后端落地再接写点。
 */
/** 「小道童 · 测试群能力」的登记：非生肖角色（`chief`），只写整轮自测上报。 */
const chiefActorDeclaration: WorkLogActorDeclaration = {
  actorKey: 'chief',
  enabled: true,
  payloadSchemaVersion: 1,
  payload: {
    fields: [
      {
        name: 'roomName',
        records: '这次自测建的群名',
        whenMissing: 'empty',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTestRoom'],
      },
      {
        name: 'seconds',
        records: '整轮用时（秒）',
        whenMissing: 'empty',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTestSeconds'],
      }
    ]
  },
  writePoints: [],
  eventKinds: ['ai-action'],
  titleKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest'],
  detailRef: [],
  explicitlyExcluded: '不记录群内每一句闲聊，只记每一步交了什么、用时与结果'
}

export const workLogActors: readonly WorkLogActorDeclaration[] = Object.freeze([
  {
    actorKey: 'zodiac-rat',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'band',
          records: '这次判出的档位，与跨资产强弱一起构成「当下是什么状态」',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rat.band'],
        },
        {
          name: 'crossAsset',
          records: '跨资产相对强弱，逐项 { asset, direction, readingRef }；只放引用，不复制读数',
          whenMissing: 'unavailable'
        },
        {
          name: 'readsState',
          records: '这一批读数整体的四态；`empty` 与 `unavailable` 各自带原因码，不许合并',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rat.readsState'],
        }
      ]
    },
    writePoints: ['W1', 'W2', 'W3'],
    eventKinds: ['rule-trigger', 'ai-action'],
    titleKeys: [
      'pages.intelligence.portal.dashboard.workLog.title.rat.ruleTrigger',
      'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction'
    ],
    detailRef: ['run', 'snapshot'],
    explicitlyExcluded: '不记读数原值（在冻结读数集里，复制就是第二份真相）；不记模型原文与提示词（只留 run 指针）。'
  },
  {
    actorKey: 'zodiac-ox',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'scheduledAt',
          records: '这一场播报的时刻（UTC ISO）；场次读不到就等于这次工作不存在，不写行',
          whenMissing: 'not-applicable'
        },
        {
          name: 'trigger',
          records: '手动点的还是定时那一拍（`manual` / `auto`），闭集二选一',
          whenMissing: 'not-applicable'
        },
        {
          name: 'slot',
          records: '播报档位（`24h` / `2h` / `1h` / `10min` / `daytype`）；不认识的档写 `other`',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.ox.slot'],
        },
        {
          name: 'itemCount',
          records: '这一批列了几项；计数永远有值（含 0），0 是「这批没有可播的」不是「读不到」',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.ox.itemCount'],
        },
        {
          name: 'deliveryState',
          records: '这一批发出去没有（`delivered` / `failed`）；失败码进 detail_ref_json.failureCode',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.ox.deliveryState'],
        }
      ]
    },
    writePoints: ['W5', 'W7'],
    eventKinds: ['ai-action', 'web-backfill'],
    titleKeys: [
      'pages.intelligence.portal.dashboard.workLog.title.ox.aiAction',
      // 播报那一行（W5）单独一个带槽位的键：对象 = 这一场发布（Chief 2026-12-11）。
      // 取证与解读仍用上面的 aiAction——三行共用一个键，殿上就分不清「播报」与「解读」。
      'pages.intelligence.portal.dashboard.workLog.title.ox.calendarBroadcast',
      // 上网取证（补共识 / 补时刻 / 补官网）：一次尝试一行，用户 2026-12-10 要求殿上看得见。
      'pages.intelligence.portal.dashboard.workLog.title.ox.webBackfill',
      // 发布解读（W8）专属：2026-12-15 用户看到解读行的头行写着「日程播报」——它借的是 aiAction，
      // 殿线即便改成读 titleKey 也只会显示「事件监听」。带 `{object}` 才能一眼看出解读的是哪一场。
      'pages.intelligence.portal.dashboard.workLog.title.ox.interpretation',
      // 同一件事拿到不对象名时走这一份无槽位键：标题里不许印字面 `{object}`（缺值就是缺值）。
      'pages.intelligence.portal.dashboard.workLog.title.ox.interpretationNoObject'
    ],
    detailRef: ['broadcast', 'web-backfill'],
    explicitlyExcluded: '不复制播报正文与对象名列表（明细表已有）；不把失败行改写成成功行——失败是发生过的事实；'
      + '上网取证只记「哪条事件、补什么、成没成、从哪个域名」，不复制页面原文（那是审计证据，不在日志里再存一份）。'
  },
  {
    actorKey: 'zodiac-tiger',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'snapshotId',
          records: '本次运行冻的那份读数集（引用，不复制读数）',
          whenMissing: 'not-applicable'
        },
        {
          name: 'snapshotHash',
          records: '读数集的内容指纹，用来证「两次读的是不是同一份」',
          whenMissing: 'not-applicable'
        },
        {
          name: 'dataDay',
          records: '触发所依据的数据日；没有数据日就整个字段不写，不写 null',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.tiger.dataDay'],
        },
        {
          name: 'legs',
          records: '六路读数各自 { leg, state, reasonCode?, direction?, value?, asOf? }；缺一路不等于那一路看空',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.tiger.legs'],
        },
        {
          name: 'questions',
          records: '六问各自 { id, status, failureReason? }（answered / empty / failed / skipped）',
          whenMissing: 'unavailable'
        },
        {
          name: 'sections',
          records: '四段的语义声明 { key, order, mapsTo }；段名不改，老记录照读',
          whenMissing: 'not-applicable'
        },
        {
          name: 'rerunOf',
          records: '重跑时指向前一次 { runId, reason, snapshotId, snapshotChanged? }；首跑不写',
          whenMissing: 'not-applicable'
        }
      ]
    },
    writePoints: ['W1', 'W2', 'W3'],
    eventKinds: ['rule-trigger', 'ai-action'],
    titleKeys: [
      'pages.intelligence.portal.dashboard.workLog.title.tiger.ruleTrigger',
      'pages.intelligence.portal.dashboard.workLog.title.tiger.aiAction'
    ],
    detailRef: ['run', 'snapshot'],
    explicitlyExcluded: '不复制读数原值（FearGreedWork 头注：只记读数集里没有的东西）；不把「缺一路」写成「那一路看空」。'
  },
  rabbitActorDeclaration,
  {
    actorKey: 'zodiac-dragon',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'releaseKey',
          records: '这场发布在日历里的身份（场次键）；找不到场次等于这次动作不成立，不写行',
          whenMissing: 'not-applicable'
        },
        {
          name: 'actual',
          records: '实际值（原值，不做二次换算）',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.dragon.actual'],
        },
        {
          name: 'forecast',
          records: '市场预期值',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.dragon.forecast'],
        },
        {
          name: 'previous',
          records: '前值',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.dragon.previous'],
        },
        {
          name: 'surpriseRef',
          records: '超没超预期的判定引用（判定在日历线，日志只抄引用，不重算）',
          whenMissing: 'not-applicable'
        },
        {
          name: 'sourceId',
          records: '这组数值来自哪个源（官方 / provider）；不许拿 provider 值顶官方值',
          whenMissing: 'unavailable'
        }
      ]
    },
    writePoints: ['W2', 'W3'],
    eventKinds: ['ai-action'],
    titleKeys: ['pages.intelligence.portal.dashboard.workLog.title.dragon.aiAction'],
    detailRef: ['snapshot', 'table-row'],
    explicitlyExcluded: '不代替日历判超预期（判定归日历线，这里只抄引用）；不把 provider 值写成官方值。'
  },
  {
    actorKey: 'zodiac-snake',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'channels',
          records: '这一篇发往哪些通道（通道 id 列表）；发往 0 个通道等于这次没发，不写成功行',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.snake.channels'],
        },
        {
          name: 'reviewResult',
          records: '过审结果（过了 / 没过 + 原因码）；不写没有判据的「大概没问题」',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.snake.reviewResult'],
        },
        {
          name: 'revisions',
          records: '这一稿改了哪几处，逐条记位置与改法；没改 = 空数组',
          whenMissing: 'empty'
        }
      ]
    },
    writePoints: [],
    eventKinds: ['ai-action'],
    titleKeys: ['pages.intelligence.portal.dashboard.workLog.title.snake.aiAction'],
    detailRef: ['broadcast'],
    explicitlyExcluded: '不记帖子正文与模型原文（行里只有指针）；不记读者凭据与通道密钥。'
  },
  {
    actorKey: 'zodiac-horse',
    enabled: false,
    payloadSchemaVersion: 1,
    payload: { fields: [] },
    writePoints: [],
    eventKinds: [],
    titleKeys: [],
    detailRef: [],
    explicitlyExcluded: '整只不记：未启用，状态条灰着；灰是启用态，不是「日志里没有行」。职责冲突待用户拍板（§4.4）。'
  },
  {
    actorKey: 'zodiac-goat',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'recordRef',
          records: '指回资金面自己的明细行 { table: mi_capital_work_records, key: runId }',
          whenMissing: 'not-applicable'
        },
        {
          name: 'stablecoinDataDay',
          records: '稳定币腿的数据日（完整 UTC 日）',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.goat.stablecoinDataDay'],
        },
        {
          name: 'etfTradingDay',
          records: 'ETF 腿的数据日（美股交易日）；周末/假期 = 确实没有交易日，不是读不到',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.goat.etfTradingDay'],
        },
        {
          name: 'gapCount',
          records: '这次工作留下的缺口条数；缺口明细在明细表的 gaps_json，0 = 没有缺口',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.goat.gapCount'],
        }
      ]
    },
    writePoints: ['W1', 'W2', 'W3'],
    eventKinds: ['rule-trigger', 'ai-action'],
    titleKeys: [
      'pages.intelligence.portal.dashboard.workLog.title.goat.ruleTrigger',
      'pages.intelligence.portal.dashboard.workLog.title.goat.aiAction'
    ],
    detailRef: ['run', 'table-row'],
    explicitlyExcluded: '不把两条腿的数据日合成一个字段（稳定币是 UTC 日、ETF 是美股交易日）；不复制缺口明细——复制就分叉。'
  },
  {
    actorKey: 'zodiac-monkey',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'itemId',
          records: '触发这次工作的那条新闻；没有 id 就不写行',
          whenMissing: 'not-applicable'
        },
        {
          name: 'storyKey',
          records: '归并后的事件键（同一件事的多条新闻共用）；挑不出实体就不写，不许编一个',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.monkey.storyKey'],
        },
        {
          name: 'sourceReadings',
          records: '六源各自的极性与强度，逐源 { source, polarity, strength, state }；没判不等于中性',
          whenMissing: 'unavailable'
        },
        {
          name: 'strengthTier',
          records: '这条判到哪一档、够不够 4–5 档；判过才有行，不许拿默认档顶',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.monkey.strengthTier'],
        },
        {
          name: 'recordRef',
          records: '指回申猴自己的记录库 { table: monkey_news_work, key: runId }',
          whenMissing: 'not-applicable'
        }
      ]
    },
    writePoints: ['W1', 'W2', 'W3'],
    eventKinds: ['rule-trigger', 'ai-action'],
    titleKeys: [
      'pages.intelligence.portal.dashboard.workLog.title.monkey.ruleTrigger',
      'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction'
    ],
    detailRef: ['run', 'table-row'],
    explicitlyExcluded: '不复制成品段落与事实段（在 monkey_news_work 里）；不把「没判」写成「中性」。'
  },
  {
    actorKey: 'zodiac-rooster',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'session',
          records: '这是哪个开盘场次（亚洲 / 欧洲 / 美洲），闭集三选一；读不到就不写行',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rooster.session'],
        },
        {
          name: 'lateCatchUp',
          records: '是不是迟到补跑；补跑必须显式标出，否则「准时看了一次」与「晚了补的」分不开',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rooster.lateCatchUp'],
        },
        {
          name: 'focusRef',
          records: '当日关注点的引用（关注点本身在别的读口，不复制正文）',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rooster.focusRef'],
        }
      ]
    },
    writePoints: ['W2', 'W3'],
    eventKinds: ['ai-action'],
    titleKeys: ['pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction'],
    detailRef: ['run', 'snapshot'],
    explicitlyExcluded: '不复述模型原文（行标题只存键与参数）；不追涨跌、不给买卖方向。'
  },
  {
    actorKey: 'zodiac-dog',
    enabled: true,
    payloadSchemaVersion: 1,
    payload: {
      fields: [
        {
          name: 'oiWindow',
          records: '持仓量这一腿的窗口与覆盖（起止时刻、覆盖了几个窗口点）',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.dog.oiWindow'],
        },
        {
          name: 'fundingWindow',
          records: '资金费率这一腿的窗口与覆盖；两条腿各记各的，不许合成一个「数据够不够」',
          whenMissing: 'unavailable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.dog.fundingWindow'],
        },
        {
          name: 'gaps',
          records: '这次工作留下的缺口，逐条 { leg, reason, detail? }；没有缺口 = 空数组',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.dog.gaps'],
        }
      ]
    },
    writePoints: ['W1', 'W2', 'W3'],
    eventKinds: ['rule-trigger', 'ai-action'],
    titleKeys: [
      'pages.intelligence.portal.dashboard.workLog.title.dog.ruleTrigger',
      'pages.intelligence.portal.dashboard.workLog.title.dog.aiAction'
    ],
    detailRef: ['snapshot'],
    explicitlyExcluded: '不复制历史序列（只记窗口与覆盖，序列在读数集里）；不把两条腿的覆盖合成一个结论。'
  },
  {
    actorKey: 'zodiac-pig',
    enabled: false,
    payloadSchemaVersion: 1,
    payload: { fields: [] },
    writePoints: [],
    eventKinds: [],
    titleKeys: [],
    detailRef: [],
    explicitlyExcluded: '整只不记：未启用，状态条灰着；启用前先有记录结构，否则灰就变成「日志里没有行」。'
  }
])

/**
 * 小道童（`chief`）的登记（2026-12-15 修正）：
 *
 * `workLogActors` 是**12 只生肖**那一张表——12 格与生肖统计只认它（守卫逐条比 `zodiacActorKeys`）。
 * 把 chief 塞进同一个数组，写者能写进去了，但 12 格会多出第 13 只、四条约定的守卫同时变红。
 * 所以它单独一份：`workLogActorOf('chief')` 照样解析得到，`workLogActors` 仍是恰好 12 条。
 */
export const chiefWorkLogActor: WorkLogActorDeclaration = chiefActorDeclaration

/** 启用的那十只（状态条亮着）。灰的两只在这里不出现，但仍在 `workLogActors` 里。 */
export const enabledWorkLogActors: readonly WorkLogActorDeclaration[] = Object.freeze(
  workLogActors.filter((actor) => actor.enabled)
)

/**
 * 按 `actorKey` 取登记。取不到就抛——写点接错一个字母时要在写之前炸出名字，
 * 而不是等 SQLite 报 `CHECK constraint failed` 让人去猜是哪一列。
 */
export function workLogActorOf(actorKey: string): WorkLogActorDeclaration {
  if (actorKey === chiefActorKey) return chiefWorkLogActor
  const declaration = workLogActors.find((actor) => actor.actorKey === actorKey)
  if (declaration === undefined) throw new Error(`work-log-actor-unknown: ${actorKey}`)
  return declaration
}

/**
 * 按设计还缺什么（§4.2 里标「待交」的那几行）。**不是待办清单**：S2 接线之前必须清零或缩到已知项。
 * 独立于登记表导出——共享类型不为一只加宽（2026-12-09 裁定）。
 */
export const workLogActorPending: Readonly<Partial<Record<ZodiacActorKey, readonly string[]>>> = Object.freeze({
  'zodiac-rat': ['待交：`band` 的档位枚举与 `crossAsset` 每项的字段名'],
  'zodiac-ox': ['待交：与 `mi_calendar_broadcast_log` 的重叠口径——哪些字段进 payload、哪些只留指针'],
  'zodiac-rabbit': ['待交：缺块的原因码表（码表在日报线手里）'],
  'zodiac-dragon': ['待交：`surpriseRef` 指向哪张表哪一列（日历线超预期判定读口未定）'],
  'zodiac-snake': ['待交：发帖台无后端，S2 没有写点；过审结果与通道的字段口径等后端定'],
  'zodiac-horse': ['待用户拍板午马职责（§4.4：留复盘还是留收盘对账）；定下来之前不启用、不写行'],
  'zodiac-monkey': ['待交：六源极性与强度的字段名与分档口径'],
  'zodiac-dog': ['待交：窗口天数与「覆盖够不够」的判据'],
  'zodiac-pig': ['待交：亥猪的量化策略／回测／Polymarket 套利记录结构；启用前先有记录结构']
})

/**
 * 指针的散文说明：闭集 `detailRef` 只回答「指向哪一类东西」，回答不了「指哪张表」。
 * 只有未羊这一条需要点名明细表与键（§4.3 保留的那张表）；其它几只是 run/snapshot 这种自明指针。
 */
export const workLogActorDetailRefNotes: Readonly<Partial<Record<ZodiacActorKey, string>>> = Object.freeze({
  'zodiac-goat': 'mi_capital_work_records（键 = runId）：明细在明细表里，殿行只放指针'
})
