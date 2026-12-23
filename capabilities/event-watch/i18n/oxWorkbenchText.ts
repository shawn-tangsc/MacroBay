/**
 * 丑牛 · 事件工作台（能力层自带文案表；与申猴/巳蛇页面同构，两语键集一致）。
 * 快照数据（队列事件名、日历条目、工作记录等）在 ui/workbench/oxWorkbenchData.ts。
 */
export const oxWorkbenchText = {
  'zh-CN': {
    brand: { title: '丑牛 · 事件工作台', em: 'EVENT DESK', sub: '宏观经济数据发布解读 · 今天哪几场发布要盯、每一场走到哪一步、没走完的卡在哪' },
    top: { toggle: '启用', disable: '停用', lastAction: '最近动作', lastTime: '今天 09:12' },
    stage: {
      name: '丑牛 · 事件监听台',
      duty: '读日历上每场发布的名字、时刻与剩余时间；发布到点后，讲这一场的偏离与含义。',
      tag: '值班中',
      status: ['丑牛正在盯今天的发布队列…', '丑牛在读核心 PCE 窗口…', '铁角在补共识：美国 · 核心 PCE…', '弯角待命，等取证结论…']
    },
    crew: {
      title: '丑牛事业部', suffix: '小弟', tabCrew: '事业部', tabLog: '最近工作记录', live: '多 agent 协作',
      note: '丑牛带的小弟：补公布时刻、补市场预期、补官网。失败每小时重试、最多 6 次，30 天没有动作就归档。',
      flow: ['铁角 取证', '弯角 校验', '丑牛 解读'],
      dutyTitle: '小弟分工', duties: ['补公布时刻', '补市场预期', '补官网'],
      resident: '常驻',
      memberNames: ['铁角 · 取证', '弯角 · 校验'],
      memberDuties: ['只读取证：读原文、抓原链接、检索标题', '校验取证结论：期次 / 测度 / 片段逐字含数 / URL'],
      memberStates: ['补共识中', '待命'],
      memberLast: ['美国 · 核心 PCE（11月）· 下次 01:30', '校验取证结论，只判 pass / reject / insufficient']
    },
    log: { title: '最近工作记录' },
    clock: {
      title: '核心指标', open: '打开关键指标', name: '核心 PCE', badge: '23 小时后', label: '预期 · 盘口', value: '3.30%',
      factsConsensus: '共识', factsPrevious: '前值', consensus: '3.4%', previous: '3.3%',
      catPce: 'PCE', catRate: '利率', more: '另有 CPI · 非农 · 利率', cpi: 'CPI', payrolls: '非农'
    },
    queue: {
      title: '未来 24 小时发布队列', hint: '按时间排序：时刻 → 还有多久',
      empty: '未来 24 小时没有已录入的发布', loading: '正在读取…', unreadable: '读不到日历', unknownRegion: '—',
      hoursMinutes: '还有 {hours} 小时 {minutes} 分钟', minutesOnly: '还有 {minutes} 分钟', underMinute: '还有不到 1 分钟',
      link: '看解读', tip: '点开一场看解读全文、证据与留痕',
      deps: ['铁角 · 取证 · 补共识中 · 美国 · 核心 PCE（11月）· 下次 01:30', '弯角 · 校验 · 待命'],
      tomorrow: '明日',
      priority: { p1: '一级', p2: '二级', phi: '高' },
      status: { done: '已出解读', pricing: '等定价', miss: '未触发', wait: '待发布' },
      rows: [
        { day: '', t: '09:12', reg: '美国', nm: '非农就业人口（11月）', pri: 'p1', st: 'done', note: '高于共识 +3.5万；下次会议降息概率 48%（-14pp）', link: true },
        { day: '', t: '11:30', reg: '美国', nm: '核心 CPI（11月）', pri: 'p1', st: 'pricing', note: '已触发，约 11:45 出结论', link: true },
        { day: '', t: '14:00', reg: '美国', nm: 'ISM 制造业 PMI（11月）', pri: 'p2', st: 'miss', note: '到点时应用未运行，超 2 小时窗', link: true },
        { day: '', t: '16:00', reg: '欧元区', nm: '工业产出（10月）', pri: 'p2', st: 'miss', note: '机构预期未取到', link: true },
        { day: 'tomorrow', t: '08:30', reg: '日本', nm: '东京 CPI 年率（12月）', pri: 'phi', st: 'wait', note: '还有 1 天 9 小时 · 1 小时档', link: true },
        { day: 'tomorrow', t: '21:30', reg: '美国', nm: '核心 PCE 年率（11月）', pri: 'p1', st: 'wait', note: '还有 23 小时 · 24h / 2h / 1h / 10m 四档提醒已排', link: true }
      ]
    },
    calendar: {
      titleTemplate: '{year} 年 {month} 月 · 发布日历',
      legend: ['已发布', '待发布', '今天', '节假日', '一级指标', '市场结构日', '重要到期'],
      nav: ['‹', '›', '回到本月', '刷新', '未来 24 小时发到手机'],
      pushBusy: '发送中…', pushSent: '已发到手机', pushEmpty: '未来 24 小时没有可发的发布', pushFailed: '发送失败',
      regionLabel: '区域', regionAll: '全部',
      regions: ['美国 22', '欧元区 5', '英国 4', '日本 3', '加拿大 4', '澳大利亚 2'],
      dows: ['一', '二', '三', '四', '五', '六', '日'],
      todayDay: 22
    },
    events: {
      titleTemplate: '{day} · 当日事件清单',
      tabsAria: '事件来源',
      tabs: { standard: '标准表（{count}）', unmapped: '未入标准表（{count}）' },
      groupTier1: '一级指标 · {count} 条', groupTier2: '二级指标 · {count} 条', groupHigh: '高重要性事件 · {count} 条',
      groupRest: '其余 {count} 条',
      statusScheduled: '待发布', statusReleased: '已发布',
      kind: { economic: '经济指标', financial: '金融事件', centralBank: '央行活动' },
      empty: '这一天没有事件', loading: '正在读取…', unreadable: '读不到日历', timeUnknown: '--:--',
      structure: '税损收割季（10-01~12-31）· 年末 window dressing（12 月最后两周）',
      more: '其余 39 条 ›',
      marketUnverified: '市场 · 未验证', queued: '排队中',
      body: { structureKey: '结构', expiryKey: '到期', expiry: '期权到期 · 1 条 · 16:00 · 日到期', more: '其余 39 条 ›' }
    },
    logRows: [
      { t: '09:12', msg: '丑牛 · 发布解读 · 美国 · 非农', st: '已出结论', c: 'ok' },
      { t: '08:40', msg: '丑牛 · 日历播报 · 加拿大 · 就业人口', st: '已发送', c: 'sent' },
      { t: '08:12', msg: '铁角 · 取证 · 美国 · 核心 PCE', st: '重试中', c: 'retry' }
    ],
    unreadable: '读不到'
  },
  'en-US': {
    brand: { title: 'Ox · Event Workbench', em: 'EVENT DESK', sub: 'Macro release desk: what to watch today, where each release stands, and what is stuck' },
    top: { toggle: 'On', disable: 'Off', lastAction: 'Last action', lastTime: 'Today 09:12' },
    stage: {
      name: 'Ox · Calendar Monitor',
      duty: 'Reads each release on the calendar, its time and remaining wait; after release, explains the deviation and meaning.',
      tag: 'On duty',
      status: ['Ox is watching today’s release queue…', 'Ox is reading the core PCE window…', 'Tiejiao is backfilling consensus: US · Core PCE…', 'Wanjiao is standing by for evidence…']
    },
    crew: {
      title: 'Ox Division', suffix: 'Deputies', tabCrew: 'Division', tabLog: 'Recent work', live: 'Multi-agent',
      note: 'Deputies: release time, market expectation, official page. Failed tries retry hourly, up to 6 times; idle for 30 days archives.',
      flow: ['Tiejiao · Evidence', 'Wanjiao · Verify', 'Ox · Interpret'],
      dutyTitle: 'Duties', duties: ['Release time', 'Market expectation', 'Official page'],
      resident: 'Resident',
      memberNames: ['Tiejiao · Evidence', 'Wanjiao · Verify'],
      memberDuties: ['Read-only evidence: original text, source link, title search', 'Verify evidence: period / measure / verbatim figure / URL'],
      memberStates: ['Backfilling consensus', 'Standing by'],
      memberLast: ['US · Core PCE (Nov) · next 01:30', 'Verify evidence: pass / reject / insufficient only']
    },
    log: { title: 'Recent work' },
    clock: {
      title: 'Key indicator', open: 'Open key indicators', name: 'Core PCE', badge: 'in 23 hours', label: 'Expected · market', value: '3.30%',
      factsConsensus: 'Consensus', factsPrevious: 'Previous', consensus: '3.4%', previous: '3.3%',
      catPce: 'PCE', catRate: 'Rate', more: 'Also CPI · Payrolls · Rate', cpi: 'CPI', payrolls: 'Payrolls'
    },
    queue: {
      title: 'Next 24h release queue', hint: 'Chronological: time → time remaining',
      empty: 'No recorded release in the next 24 hours', loading: 'Loading…', unreadable: 'Calendar unavailable', unknownRegion: '—',
      hoursMinutes: 'in {hours}h {minutes}m', minutesOnly: 'in {minutes}m', underMinute: 'in under 1m',
      link: 'Read', tip: 'Open a release for the full read, evidence and trail',
      deps: ['Tiejiao · Evidence · backfilling consensus · US · Core PCE (Nov) · next 01:30', 'Wanjiao · Verify · standing by'],
      tomorrow: 'Tomorrow',
      priority: { p1: 'Tier 1', p2: 'Tier 2', phi: 'High' },
      status: { done: 'Interpreted', pricing: 'Pricing', miss: 'Missed', wait: 'Scheduled' },
      rows: [
        { day: '', t: '09:12', reg: 'US', nm: 'Nonfarm payrolls (Nov)', pri: 'p1', st: 'done', note: 'Beat consensus by 35K; next-meeting cut odds 48% (-14pp)', link: true },
        { day: '', t: '11:30', reg: 'US', nm: 'Core CPI (Nov)', pri: 'p1', st: 'pricing', note: 'Triggered; conclusion around 11:45', link: true },
        { day: '', t: '14:00', reg: 'US', nm: 'ISM manufacturing PMI (Nov)', pri: 'p2', st: 'miss', note: 'App was not running; beyond the 2-hour window', link: true },
        { day: '', t: '16:00', reg: 'Euro area', nm: 'Industrial production (Oct)', pri: 'p2', st: 'miss', note: 'Institutional consensus unavailable', link: true },
        { day: 'tomorrow', t: '08:30', reg: 'Japan', nm: 'Tokyo CPI YoY (Dec)', pri: 'phi', st: 'wait', note: 'in 1d 9h · 1h tier scheduled', link: true },
        { day: 'tomorrow', t: '21:30', reg: 'US', nm: 'Core PCE YoY (Nov)', pri: 'p1', st: 'wait', note: 'in 23h · 24h / 2h / 1h / 10m tiers scheduled', link: true }
      ]
    },
    calendar: {
      titleTemplate: '{monthName} {year} · Release calendar',
      legend: ['Released', 'Scheduled', 'Today', 'Holiday', 'Tier 1', 'Structure day', 'Key expiry'],
      nav: ['‹', '›', 'This month', 'Refresh', 'Next 24h to phone'],
      pushBusy: 'Sending…', pushSent: 'Sent to phone', pushEmpty: 'Nothing to send in the next 24h', pushFailed: 'Send failed',
      regionLabel: 'Region', regionAll: 'All',
      regions: ['US 22', 'Euro area 5', 'UK 4', 'Japan 3', 'Canada 4', 'Australia 2'],
      dows: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      todayDay: 22
    },
    events: {
      titleTemplate: '{day} · Day event list',
      tabsAria: 'Event source',
      tabs: { standard: 'Standard ({count})', unmapped: 'Not in standard ({count})' },
      groupTier1: 'Tier 1 · {count}', groupTier2: 'Tier 2 · {count}', groupHigh: 'High importance · {count}',
      groupRest: 'Other {count}',
      statusScheduled: 'Scheduled', statusReleased: 'Released',
      kind: { economic: 'Economic indicator', financial: 'Financial event', centralBank: 'Central bank' },
      empty: 'No event on this day', loading: 'Loading…', unreadable: 'Calendar unavailable', timeUnknown: '--:--',
      structure: 'Tax-loss selling (10-01~12-31) · Year-end window dressing (last two weeks of Dec)',
      more: '39 more ›',
      marketUnverified: 'Market · unverified', queued: 'Queued',
      body: { structureKey: 'Structure', expiryKey: 'Expiry', expiry: 'Options expiry · 1 row · 16:00 · daily', more: '39 more ›' }
    },
    logRows: [
      { t: '09:12', msg: 'Ox · Release read · US · Nonfarm', st: 'Concluded', c: 'ok' },
      { t: '08:40', msg: 'Ox · Calendar broadcast · Canada · Employment', st: 'Sent', c: 'sent' },
      { t: '08:12', msg: 'Tiejiao · Evidence · US · Core PCE', st: 'Retrying', c: 'retry' }
    ],
    unreadable: 'Unreadable'
  }
} as const

export type OxWorkbenchLocale = keyof typeof oxWorkbenchText
export type OxWorkbenchText = (typeof oxWorkbenchText)['zh-CN' | 'en-US']
export function oxWorkbenchTextOf(locale: string): OxWorkbenchText {
  return locale === 'en-US' ? oxWorkbenchText['en-US'] : oxWorkbenchText['zh-CN']
}
