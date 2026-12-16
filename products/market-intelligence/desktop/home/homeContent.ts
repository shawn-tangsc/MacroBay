/**
 * 首页静态快照（唯一数据源，用户 2026-12-17：静态版照设计稿 1:1）。
 *
 * 只给壳层一个常量对象：不接 IPC、不落存储、不发请求。所有读者可见的串都是双语，壳按语言取；
 * `day` / `time` / `ordinal` 是设计稿原文（静态期不格式化，接真实数据时必须换 ISO + 统一格式）。
 */
import type { HomeFlow, HomeFloat, HomeScreenSnapshot } from '@platform/home/contracts'

import { homeRoles } from './homeRoles'
import { homeTasks } from './homeRecords'

const t = (zh: string, en: string): { 'zh-CN': string; 'en-US': string } => ({ 'zh-CN': zh, 'en-US': en })

const flows: readonly HomeFlow[] = [
    { kind: 'dispatch', from: 'lead', to: 'ox', label: t('派工', 'Assign'), title: t('调配 · 事件监听台', 'Assign · event desk'), tone: 'gold' },
    { kind: 'handoff', from: 'ox', to: 'dragon', label: t('发布到点', 'Release'), title: t('零售 月率 · 2026-10', 'Retail sales · 2026-10'), tone: 'mag' },
    { kind: 'handoff', from: 'dragon', to: 'snake', label: t('超预期', 'Beat'), title: t('宏观 → 编辑部', 'Macro → newsroom'), toStatus: 'active' },
    { kind: 'dispatch', from: 'lead', to: 'monkey', label: t('派工', 'Assign'), title: t('调配 · 情报黑市', 'Assign · intel bazaar') },
    { kind: 'handoff', from: 'monkey', to: 'snake', label: t('值得发帖', 'Worth posting'), title: t('热点巡查榜', 'Hot list'), tone: 'mag', toStatus: 'active' },
    { kind: 'handoff', from: 'rat', to: 'rabbit', label: t('相对强弱', 'Relative strength'), title: t('BTC/ETH 读数', 'BTC/ETH reading') },
    { kind: 'handoff', from: 'goat', to: 'rabbit', label: t('资金净流', 'Net flow'), title: t('稳定币 / ETF', 'Stablecoin / ETF') },
    { kind: 'handoff', from: 'tiger', to: 'snake', label: t('情绪换档', 'Sentiment shift'), title: t('恐贪与偏斜', 'Fear-greed & skew'), toStatus: 'active' },
    { kind: 'handoff', from: 'snake', to: 'external', label: t('成稿外发', 'Publish out'), title: t('对接对外频道', 'Outbound channels'), tone: 'lime' },
    { kind: 'external', to: 'external', label: t('频道推送', 'Channel push'), title: t('X / 小红书', 'X / RedNote'), tone: 'gold' },
    { kind: 'handoff', from: 'dog', to: 'rooster', label: t('杠杆状态', 'Leverage'), title: t('费率 · 加减杠杆', 'Fees · leverage') },
    { kind: 'dispatch', from: 'lead', to: 'goat', label: t('派工', 'Assign'), title: t('调配 · 资金账房', 'Assign · funds ledger'), tone: 'mag' },
    { kind: 'dispatch', from: 'lead', to: 'rooster', label: t('派工', 'Assign'), title: t('调配 · 开盘钟楼', 'Assign · market bell') },
    { kind: 'handoff', from: 'dragon', to: 'rabbit', label: t('宏观结论', 'Macro call'), title: t('写入日报六行', 'Into the daily six rows') }
  ]

const floats: readonly HomeFloat[] = [
    { text: t('派工总线', 'dispatch bus'), follow: 'lead', dy: 100, tone: 'hot' },
    { text: t('对外频道', 'outbound channels'), follow: 'external', dy: 92, tone: 'gold' },
    { text: t('事件→宏观', 'event → macro'), follow: 'dragon', dy: -48, tone: 'hot' },
    { text: t('舆情→编辑部', 'buzz → newsroom'), follow: 'monkey', dx: 40, dy: 20 },
    { text: t('资金净流', 'net flow'), follow: 'goat', dy: 42 }
  ]

export const homeContent: HomeScreenSnapshot = {
  title: t('十二生肖殿', 'Twelve Zodiac Hall'),
  titleAccent: t('NEON 协作首页', 'NEON workspace'),
  subtitle: t('topology://macrobay · dense bus · demo', 'topology://macrobay · dense bus · demo'),
  topologyTemplate: t(
    'topology://macrobay/zodiac-bus · hubs {hubs} · edges {edges} · sats {sats} · packets {packets} · 流转 {flow}',
    'topology://macrobay/zodiac-bus · hubs {hubs} · edges {edges} · sats {sats} · packets {packets} · flows {flow}'
  ),
  hud: {
    busLine: t('bus 观潮 / Macrobay', 'bus MacroBay'),
    tagline: t('小道童调配 · 祖师爷外发 · 十二生肖接力', 'chief dispatches · founder publishes · twelve seats relay')
  },
  terminalTitle: t('zsh · ~/zodiac-bus · live', 'zsh · ~/zodiac-bus · live'),
  terminalIntro: [
    { tone: 'run', text: t('zodiac-bus · 密集网络首页 · 持续运转', 'zodiac-bus · dense bus home · always running') },
    { tone: 'ok', text: t('READY 小道童调配中枢在线', 'READY chief dispatch online') },
    { tone: 'gold', text: t('READY 祖师爷对外频道待命', 'READY founder channels standing by') }
  ],
  duty: {
    actorId: 'external',
    label: t('祖师爷值班', 'Founder on duty'),
    facts: [t('今日 5 条', '5 today'), t('最近 02:36', 'last 02:36'), t('失败 0 条', '0 failed')]
  },
  usage: {
    title: t('今日用量 —', 'Usage today —'),
    meta: t('现在没有角色在干活 · 2026-12-14', 'no seat is working now · 2026-12-14')
  },
  roles: homeRoles,
  tasks: homeTasks,
  flows,
  floats,
  externalLinks: ['snake', 'rooster', 'monkey']
}
