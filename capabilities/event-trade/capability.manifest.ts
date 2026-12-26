/**
 * event-trade（辰龙 · 事件交易）能力包声明（辰龙技术契约 §9.1 / §9.8 B1b）。
 *
 * 纯执行能力：品种配置、同源价统一入口、条件判定、判断记录 store / 读口 / 作业 / 通知。
 * 辰龙角色（zodiac-dragon）留在 macro-research；本包 `agents: []`，不造隐藏 lead、不建 Bot
 * （能力注册表 2026-12-24 起允许纯执行能力无角色）。
 */
import { EVENT_TRADE_PUBLIC_QUERY_METHODS } from './contracts/publicQueryMethods'
import { EVENT_TRADE_WORK_SWEEP_JOB_ID } from './contracts/eventTradePhases'
import { eventTradeNotificationEvents } from './notifications/events'

export { eventTradeNotificationEvents } from './notifications/events'

export const eventTradeCapabilityManifest = Object.freeze({
  id: 'event-trade',
  version: 1,
  name: Object.freeze({ 'zh-CN': '事件交易', 'en-US': 'Event trade' }),
  summary: Object.freeze({
    'zh-CN': '事件窗口里的纸面判断：事件工作与判断记录、止损与等确认监听、到期核对与复盘、评分；不下单、不读账户。',
    'en-US': 'Paper judgments around event windows: event work and trade records, stop and wait-for monitoring, expiry checks and reviews, scoring; places no orders and reads no accounts.'
  }),
  /** market-watch / derivatives 提供三条同源价腿；event-watch 提供发布级事实；intelligence 编排。 */
  dependsOn: Object.freeze(['market-watch', 'derivatives', 'event-watch', 'intelligence', 'macro-research']),
  agents: Object.freeze([] as const),
  runtime: Object.freeze({
    configure: Object.freeze({ module: './entry/configureEventTradeRuntime.ts', export: 'configureEventTradeRuntime' })
  }),
  readPorts: Object.freeze({
    module: './public-query/eventTradeReadPorts.ts',
    export: 'eventTradeReadPorts'
  }),
  /** 60s 触发相位扫描（T−6h / +15m / +75m）与结论发布；不调模型（分析运行由平台 analysis-run 负责）。 */
  jobs: Object.freeze([Object.freeze({ id: EVENT_TRADE_WORK_SWEEP_JOB_ID })]),
  /** 五类通知（§5 / §10.3）：各开关独立、默认开；实际投递按平台批准表与读者开关。 */
  notifications: Object.freeze({ events: eventTradeNotificationEvents }),
  ipc: Object.freeze([
    Object.freeze({
      module: './ipc/registerEventTradeIpc.ts',
      export: 'registerEventTradeIpc',
      methods: Object.freeze(Object.values(EVENT_TRADE_PUBLIC_QUERY_METHODS))
    })
  ])
})
