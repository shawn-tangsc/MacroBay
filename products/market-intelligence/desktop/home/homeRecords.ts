/**
 * 首页静态快照的工作记录（设计稿原文：日期、时刻、徽标都照截图，不做格式化）。
 *
 * 这批是**演示数据**：`day` / `time` 是设计稿原文串，不经过平台时钟格式化——接真实数据时必须换成
 * ISO + 统一时区格式，这条写在技术稿里，不许当先例。
 */
import type { HomeTask } from '@platform/home/contracts'

const t = (zh: string, en: string): { 'zh-CN': string; 'en-US': string } => ({ 'zh-CN': zh, 'en-US': en })

const DAY_RECENT = '2026-12-14'
const DAY_OLDER = '2026-12-13'

export const homeTasks: readonly HomeTask[] = Object.freeze([
  {
    id: 'rec-01',
    day: DAY_RECENT,
    actorName: t('巳蛇 · 新闻编辑部', 'Snake · Newsroom'),
    actorId: 'snake',
    job: t('发稿', 'Publish'),
    time: '02:41',
    badge: t('成稿成功', 'Published'),
    tone: 'default',
    title: t('关于（Binance Sets Special Dividend Funding for Three ETF Perpetual Cont…', 'Binance sets special dividend funding for three ETF perpetual cont…')
  },
  {
    id: 'rec-02',
    day: DAY_RECENT,
    actorName: t('申猴 · 情报黑市', 'Monkey · Intel bazaar'),
    actorId: 'monkey',
    job: t('新闻分析', 'News analysis'),
    time: '02:26',
    badge: t('已完成', 'Done'),
    tone: 'token',
    tokenLabel: t('397.40k tok', '397.40k tok'),
    title: t('Velocity 停运：Drift 火灾受害者仅收回已被证据确认的 1.04%', 'Velocity shutdown: Drift fire victims recover only the 1.04% proven'),
    note: t('事故停运后，可核验兑付比例极低，市场情绪与叙事风险上升。', 'Recovery is minimal and unverifiable beyond the proven share; narrative risk rises.')
  },
  {
    id: 'rec-03',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:52',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('零售 月率 · 2026-10 期', 'Retail sales m/m · 2026-10')
  },
  {
    id: 'rec-04',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:52',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('ZEW经济景气 · 2026-11 期', 'ZEW sentiment · 2026-11')
  },
  {
    id: 'rec-05',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:52',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('初请失业金 · 2026-11-14 期', 'Initial claims · 2026-11-14')
  },
  {
    id: 'rec-06',
    day: DAY_RECENT,
    actorName: t('巳蛇 · 新闻编辑部', 'Snake · Newsroom'),
    actorId: 'snake',
    job: t('发稿', 'Publish'),
    time: '01:43',
    badge: t('成稿成功', 'Published'),
    tone: 'default',
    title: t('关于（Binance Sets Special Dividend Funding for Three ETF Perpetual Cont…', 'Binance sets special dividend funding for three ETF perpetual cont…')
  },
  {
    id: 'rec-07',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:42',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('密歇根信心 · 2026-11 期', 'Michigan confidence · 2026-11')
  },
  {
    id: 'rec-08',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:42',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('谘商会信心 · 2026-11 期', 'Conference Board confidence · 2026-11')
  },
  {
    id: 'rec-09',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:42',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('IFO商业景气 · 2026-11 期', 'IFO business climate · 2026-11')
  },
  {
    id: 'rec-10',
    day: DAY_RECENT,
    actorName: t('丑牛 · 事件监听台', 'Ox · Event desk'),
    actorId: 'ox',
    job: t('发布解读', 'Release read'),
    time: '01:32',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('季调后GDP · 2026-Q3 期', 'GDP seasonally adjusted · 2026-Q3')
  },
  {
    id: 'rec-11',
    day: DAY_RECENT,
    actorName: t('申猴 · 情报黑市', 'Monkey · Intel bazaar'),
    actorId: 'monkey',
    job: t('新闻分析', 'News analysis'),
    time: '00:29',
    badge: t('失败', 'Failed'),
    tone: 'fail',
    tokenLabel: t('116.50k tok', '116.50k tok'),
    title: t('比特币算力连续133天低于去年同期水平 矿业收入覆盖成本一半', 'Hashrate stays below last year for 133 days; mining revenue covers half of cost')
  },
  {
    id: 'rec-12',
    day: DAY_RECENT,
    actorName: t('卯兔 · 日报社', 'Rabbit · Daily newsroom'),
    actorId: 'rabbit',
    job: t('日报编制', 'Daily edition'),
    time: '20:00',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('2026-12-14 版 · 24 小时窗口', '2026-12-14 · 24h window')
  },
  {
    id: 'rec-13',
    day: DAY_OLDER,
    actorName: t('卯兔 · 日报社', 'Rabbit · Daily newsroom'),
    actorId: 'rabbit',
    job: t('日报编制', 'Daily edition'),
    time: '20:00',
    badge: t('已完成', 'Done'),
    tone: 'default',
    title: t('2026-12-13 版 · 24 小时窗口', '2026-12-13 · 24h window')
  },
  {
    id: 'rec-14',
    day: DAY_OLDER,
    actorName: t('子鼠 · 行情观察台', 'Rat · Market watch'),
    actorId: 'rat',
    job: t('行情观察', 'Market watch'),
    time: '19:59',
    badge: t('已完成', 'Done'),
    tone: 'token',
    tokenLabel: t('286.70k tok', '286.70k tok'),
    title: t('纳指急动（QQQ 代理）', 'Nasdaq move (QQQ proxy)')
  },
  {
    id: 'rec-15',
    day: DAY_OLDER,
    actorName: t('申猴 · 情报黑市', 'Monkey · Intel bazaar'),
    actorId: 'monkey',
    job: t('新闻分析', 'News analysis'),
    time: '23:52',
    badge: t('已完成', 'Done'),
    tone: 'token',
    tokenLabel: t('447.80k tok', '447.80k tok'),
    title: t('摘要 TVL 自停机公告发布后下跌 82%，仍有 874 万美元资产在链上', 'TVL falls 82% after shutdown notice; $8.74M stays on chain')
  }
])
