import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { DatabaseSync } from 'node:sqlite'

import type { MarketCalendarEvent, MarketCalendarPage } from '../../contracts/macro/marketCalendarQueryContracts'

import { isMarketAnalysisModelSet } from '../intelligence/application/marketAnalysisSettings'
import { createCalendarInterpretationGenerator } from '../intelligence/macro-calendar/interpretation/calendarEventInterpretationGenerator'
import {
  calendarInterpretationDshTimeoutMs, createCalendarInterpretationDshInvoke, type CalendarInterpretationDshRuntime
} from '../intelligence/macro-calendar/interpretation/calendarInterpretationDshInvoke'
import { createCalendarInterpretationIoStore, type CalendarInterpretationIoStore }
  from '../intelligence/macro-calendar/interpretation/calendarInterpretationIoStore'
import { MODULE_ZODIAC, dshAnalysisRoleForZodiacKey } from '../../contracts/analysisDshRoles'
import { resolveDshRuntimeForRole } from '../intelligence/analysis/analysisDshRuntime'
import { createMacroCalendarInterpretationService, type MacroCalendarInterpretationService }
  from '../intelligence/macro-calendar/macroCalendarEventInterpretationService'
import { interpretationFactsOfEvent }
  from '../intelligence/macro-calendar/interpretation/calendarInterpretationFacts'
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import { createWorkLogWritePoints, type WorkLogWritePoints } from '../intelligence/store/workLogWritePoints'
import { createWorkLogStore } from '../intelligence/store/workLogStore'
import { createCalendarInterpretationOnRelease, calendarBackfillLogFields }
  from '../intelligence/macro-calendar/interpretation/calendarEventInterpretationBackfillJob'
import { setCalendarInterpretationReleaseRunner }
  from '../intelligence/macro-calendar/interpretation/calendarInterpretationReleaseBridge'
import {
  readCalendarInterpretation, recordCalendarInterpretationDelivered
} from '../intelligence/macro-calendar/interpretation/calendarEventInterpretationStore'
import {
  buildCalendarInterpretationRequest, interpretationPeriodLabelOf, renderCalendarInterpretationNotification
} from '../intelligence/macro-calendar/calendarInterpretationPush'
import { macroCalendarAuthor } from '../intelligence/macro-calendar/macroCalendarAuthor'

/**
 * 日历「事件解读」的装配：用哪份库、哪个模型实例、哪个读口。
 *
 * 从 `calendarReadings.ts` 抽出来（2026-12-10）：那边已经 514 行，再往它身上加「显式模型」
 * 就顶穿体积门禁。判据与文案都不在这里（`macroCalendarEventInterpretationService` 负责）。
 */
export function wireMacroCalendarEventInterpretation(deps: Readonly<{
  repository: Pick<import('../intelligence/macro-calendar/macroCalendarRepository').MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
  database: DatabaseSync
  /**
   * 平台的结构化调用口（**带 providerId/modelId**）：这一层要能显式点名模型，
   * 所以不收「生成器那一侧那个不带模型字段的窄签名」。
   */
  /**
   * 旧参数：**2026-12-15 起解读不再走产品侧模型服务**（用户：「解读改走 DSH 丑牛」）。
   * 类型与装配方照旧保留，这里**一次都不读**——与 `jobRuntime` 同一个处理方式，
   * 免得为了删一行参数去动装配链的五个文件。
   */
  invoke: StructuredModelInvocationService['invoke']
  /** 同上：旧参数，已不读（模型由丑牛那只 bot 自己的配置决定）。 */
  readModel?: () => Promise<Readonly<{ providerId?: string; modelId?: string }>>
  now?: () => string
  /** 用量计数落一行结构化日志（仓库里没有用量报告设施，报告按这个 marker 聚合）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  /**
   * 月页那一份读口（与日历界面同一份，2026-12-10 事故）：补生成的候选必须从「有效事件」
   * 里挑（已发布 + 合并后的实际值），不能读 revisions 的 lifecycle_state。
   * 不传＝这一路没有有效读口，作业注册不了（宁可不跑，也不退回陈旧口径）。
   */
  queryMonth?: (input: unknown) => MarketCalendarPage
  /**
   * 殿那一行写进**哪个库**：殿读的是分析库（`marketAnalysisRuntime.repository.workLogRead`），
   * 所以写点必须用分析库的 `workLogWrites`。2026-12-11 真机：这一路按日历库建写点，
   * 于是「写进去了、殿上没有」——与身份键对不上是同一类错（写一处、读另一处）。
   * 不传＝按本库建（只有测试/演示装配会这样）。
   */
  workLogWrites?: Pick<WorkLogWritePoints, 'interpretationRecorded'>
  /** 一次任务一份独立上下文（§3.6）的端口：没接就不开 part（旁路，解读照常）。 */
  partSessions?: import('../intelligence/macro-calendar/calendarEvidencePartSession').EvidencePartPorts
  /** 解读出稿推手机；不传＝这一路不推（测试与演示装配）。 */
  submitNotification?: (request: NotificationSubmitRequest) => Promise<Readonly<{ kind?: string }>>
  /** 高档自动补生成：没有作业运行时就不注册（测试与演示装配可以不排作业）。 */
  /**
   * 旧参数：**2026-12-15 起不再注册任何定时作业**（用户：「我不需要你补生成」）。
   * 类型留 `unknown`：装配方照旧传，这里**一次都不读**——留着只为不改装配签名。
   */
  jobRuntime?: unknown
  readLocale?: () => Promise<'zh-CN' | 'en-US'>
  /**
   * **按事件键取这一条事件**（2026-12-13）：读者手里只有 UUID，解读请求要把它解成
   * 「哪一期、值是多少」。与月页同一个读口（同一份名称/覆盖层/单位归一），这里只做转接。
   */
  queryEventByKey?: (input: Readonly<{ eventKey: string; locale: 'zh' | 'en'; asOf: string }>) =>
    MarketCalendarEvent | undefined
  /**
   * 写解读正文的那只 DSH bot（默认按角色表取丑牛）：只在测试/演示装配里替换。
   * 拿不到运行时 → 具名失败 `dsh-runtime-unavailable`，**不退回产品本地模型**。
   */
  resolveDshRuntime?: () => Promise<CalendarInterpretationDshRuntime | undefined>
  /** 回执行（`mi_calendar_interpretation_io`）：不传就按本库建（与解读行同库，保留期一处说了算）。 */
  interpretationIo?: CalendarInterpretationIoStore
}>): MacroCalendarInterpretationService {
  const now = deps.now ?? (() => new Date().toISOString())
  /** 没试的那条一天只记一次（事件 × UTC 日 × 结果）：后台每 10 分钟重看同一批。 */
  const interpretationNotAttemptedSeen = new Set<string>()
  /**
   * **殿的写点**（用户 2026-12-11）：解读出稿时写一行工作日志，殿上才看得到「丑牛解读了哪条发布」。
   * 与播报、取证同一张表、同一只丑牛；正文不进日志，只留指针。
   */
  /**
   * 回执行与解读行**同一个库**：保留期、备份、删库都一起走，不跨库对账。
   * 建表是增量且幂等（`create table if not exists`），不占 `mi_macro_calendar_migrations` 的版本。
   */
  const interpretationIo = deps.interpretationIo ?? createCalendarInterpretationIoStore(deps.database)
  const interpretationWorkLog = deps.workLogWrites ?? createWorkLogWritePoints({
    database: deps.database, workLog: createWorkLogStore(deps.database)
  })
  const interpretation = createMacroCalendarInterpretationService({
    repository: deps.repository, database: deps.database,
    // 诊断日志（`MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED`）走装配注入的日志口。
    ...(deps.log === undefined ? {} : { log: (level: 'info' | 'warn' | 'error', event: string,
      fields: Record<string, unknown>) => deps.log?.(level, event, fields) }),
    // 一次任务一份独立上下文（§3.6）：手动解读真跑模型时开一条，跑完留一条结束消息。
    ...(deps.partSessions === undefined ? {} : { partSessions: deps.partSessions }),
    /**
     * **读者点按钮那条路的反查**（2026-12-13）：只有事件键时，按标准表取出这一期的有效事件，
     * 再用与补生成同一处的事实拼法。取不到就返回 undefined，服务侧会如实报 `event-unresolved`
     * 并记一行日志——不再静默早退。
     */
    ...(deps.queryEventByKey === undefined ? {} : {
      readFacts: (input: Readonly<{ eventKey: string; locale: 'zh-CN' | 'en-US' }>) => {
        const event = deps.queryEventByKey!({
          eventKey: input.eventKey, locale: input.locale === 'en-US' ? 'en' : 'zh', asOf: now()
        })
        return event === undefined ? undefined : interpretationFactsOfEvent(event)
      }
    }),
    onReady: (entry) => {
      /**
       * **殿上那一行必须带对象**（2026-12-15 真机：推送收到了、殿里三行全不见）。
       * 「可汇报」过滤要求有对象/摘要/条数之一，而解读行只写指针，于是整行被筛掉。
       * 对象是读者看得懂的那句：事件名（不是指标码）· 期次（`YYYY-MM 期`）。
       * 名字与期次的写法与推送首行**同一处**（`interpretationPeriodLabelOf`），不另拼一份。
       */
      interpretationWorkLog.interpretationRecorded({
        eventKey: entry.eventKey, dataKey: entry.dataKey, occurredAt: entry.generatedAt,
        ...(interpretationObjectOf(entry) === undefined ? {} : { object: interpretationObjectOf(entry)! })
      })
      /**
       * 解读出稿推手机（用户 2026-12-11）：与殿行同一时刻、同一判据（只认 ready）。
       * **推送失败只记具名原因，绝不回滚**——解读已经 ready、殿行已经写了。
       * 没有正文就不提交（不发「解读生成中」这类占位）。
       */
      if (deps.submitNotification !== undefined) {
        const textOf = (locale: 'zh-CN' | 'en-US'): string | undefined => {
          try {
            const row = readCalendarInterpretation(deps.database, {
              eventKey: entry.eventKey, dataKey: entry.dataKey, locale
            })
            return row?.state === 'ready' ? row.text : undefined
          } catch { return undefined }
        }
        const zhText = textOf('zh-CN')
        const enText = textOf('en-US')
        const content = renderCalendarInterpretationNotification({
          eventName: entry.title,
          ...(entry.periodKey === undefined ? {} : { periodKey: entry.periodKey }),
          ...(zhText === undefined ? {} : { 'zh-CN': zhText }),
          ...(enText === undefined ? {} : { 'en-US': enText })
        })
        /**
         * **取不到成品就不提交**（2026-12-13 真机 `notification.copy-missing`）：以前这里把一份
         * 空/半份 copy 交给平台，换回一个被拒的回执——读者没收到、日志里只有平台那一行，查不出
         * 是哪一句缺。现在零提交，并留一行具名日志（哪条发布、哪种语言）。
         */
        if (content === undefined) {
          deps.log?.('warn', 'MI_CALENDAR_INTERPRETATION_COPY_MISSING', {
            eventKey: entry.eventKey, language: entry.locale
          })
        } else {
          /**
           * **署谁：宏观日历这条线＝辰龙**（`macroCalendarAuthor`，与播报同一取口）。
           *
           * 2026-12-15 之前这里从不传 `sourceAgentId`——解读推送整条没有作者，读者回复会落到平台
           * 默认角色，而不是写这段解读的丑牛。取不到作者就**不发**（与播报同一条路：不回落退役 id、
           * 也不默认），并留一行具名日志；稿子已经 ready、殿行已经写了，这里只影响「推不推」。
           */
          const author = macroCalendarAuthor()
          if (author === undefined) {
            deps.log?.('warn', 'MI_CALENDAR_INTERPRETATION_AUTHOR_MISSING', {
              eventKey: entry.eventKey, dataKey: entry.dataKey
            })
            return
          }
          /**
           * 推送被受理后把「客户收到的那一份原文」落到解读行（用户 2026-12-12）：
           * 抽屉第一块读它，与手机**逐字一致**；推失败/没推过就什么都不写，那块整块不画。
           */
          void Promise.resolve(deps.submitNotification(buildCalendarInterpretationRequest({
            eventKey: entry.eventKey, dataKey: entry.dataKey, content, occurredAt: entry.generatedAt,
            // 版本进去重键：重生成是真新一条，同一次生成重复提交仍去重。
            generation: entry.generation,
            sourceAgentId: author
          }))).then((outcome) => {
            if (outcome.kind !== 'accepted' && outcome.kind !== 'merged') return
            for (const locale of ['zh-CN', 'en-US'] as const) {
              const rendered = content[locale]
              if (rendered === undefined) continue
              recordCalendarInterpretationDelivered(deps.database, {
                eventKey: entry.eventKey, dataKey: entry.dataKey, locale, generation: entry.generation,
                title: rendered.title, body: rendered.body
              })
            }
          }).catch((error: unknown) => {
            deps.log?.('warn', 'MI_CALENDAR_INTERPRETATION_PUSH_FAILED', {
              eventKey: entry.eventKey, reason: error instanceof Error ? error.message : 'threw'
            })
          })
        }
      }
    },
    generator: createCalendarInterpretationGenerator({
      database: deps.database, now,
      /**
       * **换调用点，不加开关**（用户 2026-12-15）：解读正文由 DSH 丑牛写，产品侧模型服务不再参与。
       * 失败一律具名（`dsh-runtime-unavailable` / `dsh-invoke-failed` / 端口自己的码），
       * 没有「悄悄退回本地模型」这条暗路——回退靠 revert 这一笔。
       */
      invoke: createCalendarInterpretationDshInvoke({
        resolveRuntime: deps.resolveDshRuntime ?? calendarInterpretationDshRuntime,
        timeoutMs: calendarInterpretationDshTimeoutMs,
        io: interpretationIo,
        ...(deps.log === undefined ? {} : {
          log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) =>
            deps.log?.(level, event, fields)
        })
      }),
      // 诊断走装配注入的日志出口（console.log 进不了 app.log，2026-12-11 真机）。
      ...(deps.log === undefined ? {} : {
        log: (level, event, fields) => deps.log!(level, event, fields)
      }),
      /**
       * **「用了模型」和「没试」分成两条 marker**（2026-12-10 真机）：同一天内已失败过的事件，
       * 生成器直接返回缓存失败、一次模型都没调。以前照样记 `USAGE ... state: failed`，
       * 运维看到「有失败、没有运行」，分不清是调度坏了还是本来就没试。
       *
       * 没试的那条按 **事件 × UTC 日** 去重：后台补生成每 10 分钟重看同一批，不去重就是一天上百行。
       */
      count: (line) => {
        if (line.attempted) {
          deps.log?.('info', 'MI_CALENDAR_INTERPRETATION_USAGE', { ...line })
          return
        }
        const day = new Date().toISOString().slice(0, 10)
        const key = `${line.eventKey}|${day}|${line.state}`
        if (interpretationNotAttemptedSeen.has(key)) return
        interpretationNotAttemptedSeen.add(key)
        deps.log?.('info', 'MI_CALENDAR_INTERPRETATION_NOT_ATTEMPTED', { ...line, day })
      }
    }),
    now
  })
  /**
   * **把「发布到点」那一下接到解读上**（用户 2026-12-15：第一时间拿到最新发布的解读）。
   *
   * 晚期绑定：播报那一拍只喊一声（`runCalendarInterpretationRelease`），这里挂上真正的运行器。
   * **绝不挂通用值写入口**——网上补值也走值写入，挂在那儿就会「补到一个值 → 冒出一条解读」，
   * 正是用户说的「解读是解读，补值是补值」。窗口仍是 45 分钟（`releaseWindowMs` 默认值），
   * 老场次进不来；一份发布仍只主指标一条（`collapseToOnePerRelease`）。
   */
  if (deps.readLocale !== undefined && deps.queryMonth !== undefined) {
    const onRelease = createCalendarInterpretationOnRelease({
      readEffectiveMonth: effectiveMonthReaderOf(deps.queryMonth),
      interpretation, now, readLocale: deps.readLocale,
      ...(deps.log === undefined ? {} : { log: (line) => deps.log!('info', line.marker, calendarBackfillLogFields(line)) })
    })
    setCalendarInterpretationReleaseRunner(() => onRelease.runOnce(),
      (event, fields) => deps.log?.('warn', event, fields))
  }
  return interpretation
}

/**
 * 把月页读口的**分页**收成「这个月的有效事件」：翻完游标（页上限 100 条，10 月这种密月要翻几页），
 * 读不到就返回空——作业据此不生成，不编候选。
 */
function effectiveMonthReaderOf(
  queryMonth: (input: unknown) => MarketCalendarPage
): (input: Readonly<{ month: string; asOf: string; locale: 'zh-CN' | 'en-US' }>) => readonly MarketCalendarEvent[] {
  return (input) => {
    const events: MarketCalendarEvent[] = []
    let cursor: string | undefined
    for (let page = 0; page < 20; page += 1) {
      const result = queryMonth({ month: input.month, locale: input.locale === 'zh-CN' ? 'zh' : 'en',
        asOf: input.asOf, ...(cursor === undefined ? {} : { cursor }) })
      if (result.state !== 'available') return []
      events.push(...result.events)
      if (result.nextCursor === undefined) break
      cursor = result.nextCursor
    }
    return events
  }
}

/**
 * 把「读者配置的分析模型」贴到每一次调用上（**唯一一处**）。
 *
 * 为什么必须显式：平台默认解析取「第一家 enabled 且就绪的供应商」，而「就绪」只按端点通不通判，
 * 鉴权被拒（401）的供应商也算就绪——日历解读就是这么落到一家调不通的供应商上，
 * 而分析线（配置里写着 `deepseek:deepseek-flash`）同一天全部成功。
 *
 * 边界：`readModel` 没接、读失败、或还没选模型 → **回落到平台默认解析**，并留一条
 * `MI_CALENDAR_INTERPRETATION_MODEL_FALLBACK`。回落是例外，必须看得见。
 */
/**
 * 殿行对象：`事件名 · 2026-11 期`。
 *
 * 事件名取 `entry.title`——它已经是 `readableName` 的产物（注册名表 → 指标名表 → 码兜底），
 * 与推送首行同一个名字；期次写法走 `interpretationPeriodLabelOf`（`2026-M11` → `2026-11`）。
 * 两样都取不到就**不给对象**（渲染侧落「对象未提供」），不编一句。
 */
export function interpretationObjectOf(
  entry: Readonly<{ title?: string; periodKey?: string }>
): string | undefined {
  const name = (entry.title ?? '').trim()
  if (name === '') return undefined
  const period = interpretationPeriodLabelOf(entry.periodKey)
  return period === undefined ? name : `${name} · ${period} 期`
}

/**
 * 写解读正文的那只 bot：`MODULE_ZODIAC['macro-calendar']` → 角色表里的丑牛（2026-12-10 移交，
 * 角色键 `calendarBroadcast`）。**认不出就返回 undefined**——调用方落 `dsh-runtime-unavailable`，
 * 不许拿「默认那只 bot」顶上（那会让读者看到别人的署名）。
 */
export function calendarInterpretationDshRuntime(): Promise<CalendarInterpretationDshRuntime | undefined> {
  const zodiacKey = MODULE_ZODIAC['macro-calendar']
  if (zodiacKey === undefined) return Promise.resolve(undefined)
  const role = dshAnalysisRoleForZodiacKey(zodiacKey)
  if (role === undefined) return Promise.resolve(undefined)
  return resolveDshRuntimeForRole(role.agentId).catch(() => undefined)
}

export function withAnalysisModel(
  invoke: StructuredModelInvocationService['invoke'],
  readModel?: () => Promise<Readonly<{ providerId?: string; modelId?: string }>>,
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
): StructuredModelInvocationService['invoke'] {
  return async (request) => {
    const settings = await readModel?.().catch(() => undefined)
    // 「有没有选模型」只用一处判据（与分析线同一个 `isMarketAnalysisModelSet`）。
    const selected = settings?.providerId !== undefined && settings.modelId !== undefined
      ? { providerId: settings.providerId, modelId: settings.modelId } : undefined
    if (selected === undefined || !isMarketAnalysisModelSet(selected)) {
      log?.('warn', 'MI_CALENDAR_INTERPRETATION_MODEL_FALLBACK', { reason: 'analysis-model-unset' })
      return invoke(request)
    }
    // 显式点名：平台不再去猜「第一家就绪的供应商」。
    return invoke({ ...request, providerId: selected.providerId, modelId: selected.modelId })
  }
}
