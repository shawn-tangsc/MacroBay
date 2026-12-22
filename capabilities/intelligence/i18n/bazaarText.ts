/**
 * 申猴 · 情报黑市（v2 静态还原）的中英两套界面文案。
 *
 * 键空间：`pages.intelligence.bazaar.*`；能力自持（同 we-media newsroomText），由
 * `bazaarTextRuntime` 按壳层语言解析；组件只写键/模板，不写字面量。
 * 内容数据（新闻标题/正文/解读、热点 tag、时刻）不在这里；状态/枚举/标签/模板/占位都走这里。
 */
export type BazaarTextLanguage = 'zh-CN' | 'en-US'

export const bazaarText = {
  'zh-CN': {
    brand: {
      title: '申猴 · 情报黑市',
      badge: 'INTELLIGENCE BAZAAR',
      sub: '观潮 / MacroBay · 7 个新闻源 · 热点另榜'
    },
    pill: {
      idle: 'IDLE · 空闲',
      busy: 'BUSY · 班组在动',
      source: '热点库 + 舆情库 · 真实抓取',
      rule: '每条新新闻自动交给申猴'
    },
    common: {
      dash: '—'
    },
    detail: {
      empty: '点选热点或舆情，查看详情'
    },
    stage: {
      monkey: '申猴',
      statusIdle: '申猴待命',
      statusNews: '申猴判读：{title}',
      statusHot: '申猴盯热点 #{rank}：{tag}',
      statusHotPrefix: '申猴盯热点 ',
      statusHotRank: '#{rank}',
      statusHotSuffix: '：{tag}',
      flowQing: '青尾 取数',
      flowMo: '墨尾 提炼',
      flowMonkey: '申猴 终审',
      arrow: '→',
      deputyQing: '青尾',
      deputyMo: '墨尾',
      roleQing: '取数 · zodiac-monkey-fetch',
      roleMo: '提炼 · zodiac-monkey-digest',
      idle: '待命',
      busyQing: '正在取数',
      busyMo: '正在提炼',
      noTask: '暂无进行中的任务'
    },
    slip: {
      hot: '热点 #{rank}',
      captured: '抓取 {time}',
      scanHot: '申猴盯榜',
      news: '舆情',
      scanNews: '申猴判读中',
      importance: '重要性 {n}',
      discussing: '讨论 {n}'
    },
    terminal: {
      separator: '：',
      qing: {
        source: '原文来源',
        topic: '话题',
        discussing: '讨论数',
        link: '原链接',
        handover: '交原文包',
        excerpt: '正文摘录',
        body: '正文',
        chars: '全文字数',
        sourceHot: '币安广场热榜 · 排名 {rank}',
        sourceLine: '{source} · {time}',
        linkHot: '币安广场话题页 · 已取',
        linkGot: '{host} · 已取',
        bodyFailed: '没有正文（没抓到）',
        bodyShort: '没有正文（太短）',
        toMo: '→ 墨尾'
      },
      mo: {
        kind: '事件类',
        importance: '重要性',
        draft: '草稿',
        fact: '事实',
        magnitude: '量级',
        magnitudeValue: '{n}/10',
        audience: '谁最关心',
        handover: '交草稿',
        toMonkey: '→ 申猴终审'
      }
    },
    hot: {
      title: '热点追踪',
      subtitle: '币安广场热榜 · 与舆情流水分开',
      meta: '抓取 {time} · {count} 条',
      expired: ' · 榜单已过期',
      importance: '重要性 {n}',
      discussing: '讨论 {n}',
      kicker: '热点追踪 · 币安广场热榜 #{rank}',
      interpretation: '解读',
      link: '来源',
      openTopic: '打开话题页',
      noInterpretation: '（本条暂无解读）'
    },
    news: {
      title: '舆情流水',
      subtitle: '按发布时间 · 新 → 旧',
      windowGroup: '时间窗口',
      windows: {
        all: '最近 60 条',
        '1h': '1 小时',
        '4h': '4 小时',
        '24h': '24 小时',
        '7d': '7 天'
      },
      meta: '{count} 条 · 最新 {time}',
      emptyFiltered: '当前筛选下没有条目',
      kicker: '舆情流水 · 新闻条目',
      discussing: '讨论 {n}',
      published: '发布 {time}',
      deepRead: '深读 {value}',
      deepReadYes: '是',
      deepReadNo: '否',
      deepReadUnanswered: '未回答',
      audienceChip: '受众 {value}',
      scoreStateAdmission: '评分状态：仅完成收录，尚未评分。页面不补分数。',
      originalTitle: '原文标题',
      factTitle: '事实',
      interpretationFactTitle: '解读 · 事实',
      marketTitle: '解读 · 市场影响',
      excerptTitle: '正文摘录（库内原文前 {n} 字，全文 {m} 字）',
      excerptTitleNoFull: '正文摘录（库内原文前 {n} 字）',
      emptyBody: '库内暂无正文与解读。',
      linkTitle: '原链接',
      whyTitle: '为什么值得分析',
      magnitudeStat: '量级 {n}/10',
      systemicStat: '系统节点 {value}',
      systemicYes: '是',
      systemicNo: '否',
      sensitivityStat: '市场敏感度 {value}',
      scale: {
        s1: 'S1 规模',
        s2: 'S2 波及范围',
        s3: 'S3 结构性',
        s4: 'S4 罕见度',
        s5: 'S5 时效'
      },
      formula: '清单总分 {score} = 4×{s1} + 2×{s2} + 2×{s3} + 2×{s4} + 3×{s5}',
      audienceTitle: '谁最关心',
      economicTitle: '经济影响',
      extractedTitle: '这条新闻拆出了什么',
      kind: '事件类',
      entities: '涉及实体',
      quotes: '原文引句',
      checksTitle: '读数核对',
      checkLine: '{label}：{value} · {time}',
      checkLineNoTime: '{label}：{value}',
      invalidationTitle: '什么情况下这个看法会变',
      deepReviewTitle: '要不要转深评',
      deepReviewYes: '要转',
      deepReviewNo: '不转'
    },
    time: {
      daySep: '{month} 月 {day} 日'
    },
    kind: {
      exploit: '漏洞利用',
      halt: '暂停交易·提现',
      listing: '上币·上线',
      delisting: '下架·停止交易',
      etfApproval: 'ETF 审批',
      enforcement: '执法·处罚',
      macroRelease: '宏观数据发布',
      policy: '政策·监管规则',
      marketMove: '行情波动',
      etfFlow: 'ETF 资金流',
      capitalFlow: '资金流',
      corporate: '公司动态',
      other: '其他'
    },
    source: {
      secRss: 'SEC 监管公告',
      coindeskRss: 'CoinDesk 新闻',
      binanceAnnouncements: '币安公告',
      binanceSquareNews: '币安广场新闻',
      okxLatestAnnouncements: 'OKX 公告',
      federalReserveRss: '美联储新闻稿',
      cftcRss: 'CFTC 监管公告'
    },
    sensitivity: {
      high: '高',
      medium: '中',
      low: '低'
    }
  },
  'en-US': {
    brand: {
      title: 'Monkey · Intelligence Bazaar',
      badge: 'INTELLIGENCE BAZAAR',
      sub: 'MacroBay · 7 news sources · hot topics on a separate board'
    },
    pill: {
      idle: 'IDLE · Standby',
      busy: 'BUSY · Crew working',
      source: 'Hot topics + Sentiment · captured from sources',
      rule: 'Every new story is sent to Monkey automatically'
    },
    common: {
      dash: '—'
    },
    detail: {
      empty: 'Select a hot topic or news item to view details'
    },
    stage: {
      monkey: 'Monkey',
      statusIdle: 'Monkey standing by',
      statusNews: 'Monkey reading: {title}',
      statusHot: 'Monkey watching hot topic #{rank}: {tag}',
      statusHotPrefix: 'Monkey watching hot topic ',
      statusHotRank: '#{rank}',
      statusHotSuffix: ': {tag}',
      flowQing: 'Qingwei · Fetch',
      flowMo: 'Mowei · Distill',
      flowMonkey: 'Monkey final review',
      arrow: '→',
      deputyQing: 'Qingwei',
      deputyMo: 'Mowei',
      roleQing: 'Fetch · zodiac-monkey-fetch',
      roleMo: 'Distill · zodiac-monkey-digest',
      idle: 'Standby',
      busyQing: 'Fetching',
      busyMo: 'Distilling',
      noTask: 'No task in progress'
    },
    slip: {
      hot: 'Hot topic #{rank}',
      captured: 'Captured {time}',
      scanHot: 'Monkey watching the board',
      news: 'Sentiment',
      scanNews: 'Monkey reading',
      importance: 'Importance {n}',
      discussing: 'Discussions {n}'
    },
    terminal: {
      separator: ': ',
      qing: {
        source: 'Source',
        topic: 'Topic',
        discussing: 'Discussions',
        link: 'Original link',
        handover: 'Hand off source pack',
        excerpt: 'Body excerpt',
        body: 'Body',
        chars: 'Full-text characters',
        sourceHot: 'Binance Square hot board · rank {rank}',
        sourceLine: '{source} · {time}',
        linkHot: 'Binance Square topic page · fetched',
        linkGot: '{host} · fetched',
        bodyFailed: 'No body (could not be fetched)',
        bodyShort: 'No body (too short)',
        toMo: '→ Mowei'
      },
      mo: {
        kind: 'Event kind',
        importance: 'Importance',
        draft: 'Draft',
        fact: 'Facts',
        magnitude: 'Magnitude',
        magnitudeValue: '{n}/10',
        audience: 'Who cares most',
        handover: 'Hand off draft',
        toMonkey: '→ Monkey final review'
      }
    },
    hot: {
      title: 'Hot topics',
      subtitle: 'Binance Square hot board · separate from Sentiment',
      meta: 'Captured {time} · {count} items',
      expired: ' · board expired',
      importance: 'Importance {n}',
      discussing: 'Discussions {n}',
      kicker: 'Hot topics · Binance Square hot board #{rank}',
      interpretation: 'Interpretation',
      link: 'Source',
      openTopic: 'Open topic page',
      noInterpretation: '(No interpretation for this topic)'
    },
    news: {
      title: 'Sentiment stream',
      subtitle: 'By publish time · new → old',
      windowGroup: 'Time window',
      windows: {
        all: 'Latest 60',
        '1h': '1 hour',
        '4h': '4 hours',
        '24h': '24 hours',
        '7d': '7 days'
      },
      meta: '{count} items · latest {time}',
      emptyFiltered: 'No items under this filter',
      kicker: 'Sentiment stream · news item',
      discussing: 'Discussions {n}',
      published: 'Published {time}',
      deepRead: 'Deep read {value}',
      deepReadYes: 'Yes',
      deepReadNo: 'No',
      deepReadUnanswered: 'Not answered',
      audienceChip: 'Audience {value}',
      scoreStateAdmission: 'Scoring status: collected only, not scored yet. This page does not fill in a score.',
      originalTitle: 'Original title',
      factTitle: 'Facts',
      interpretationFactTitle: 'Interpretation · Facts',
      marketTitle: 'Interpretation · Market impact',
      excerptTitle: 'Body excerpt (first {n} chars of the stored original, {m} in total)',
      excerptTitleNoFull: 'Body excerpt (first {n} chars of the stored original)',
      emptyBody: 'No body or interpretation stored for this item.',
      linkTitle: 'Original link',
      whyTitle: 'Why it was analysed',
      magnitudeStat: 'Magnitude {n}/10',
      systemicStat: 'Systemic node {value}',
      systemicYes: 'Yes',
      systemicNo: 'No',
      sensitivityStat: 'Market sensitivity {value}',
      scale: {
        s1: 'S1 Scale',
        s2: 'S2 Reach',
        s3: 'S3 Structural',
        s4: 'S4 Rarity',
        s5: 'S5 Timeliness'
      },
      formula: 'Checklist score {score} = 4×{s1} + 2×{s2} + 2×{s3} + 2×{s4} + 3×{s5}',
      audienceTitle: 'Who cares most',
      economicTitle: 'Economic impact',
      extractedTitle: 'What this story yields',
      kind: 'Event kind',
      entities: 'Entities',
      quotes: 'Quotes',
      checksTitle: 'Readings checked',
      checkLine: '{label}: {value} · {time}',
      checkLineNoTime: '{label}: {value}',
      invalidationTitle: 'What would change this view',
      deepReviewTitle: 'Send for deep review?',
      deepReviewYes: 'Yes',
      deepReviewNo: 'No'
    },
    time: {
      daySep: '{month}/{day}'
    },
    kind: {
      exploit: 'Exploit',
      halt: 'Trading/withdrawal halt',
      listing: 'Listing',
      delisting: 'Delisting',
      etfApproval: 'ETF approval',
      enforcement: 'Enforcement',
      macroRelease: 'Macro release',
      policy: 'Policy & rules',
      marketMove: 'Market move',
      etfFlow: 'ETF flow',
      capitalFlow: 'Capital flow',
      corporate: 'Corporate',
      other: 'Other'
    },
    source: {
      secRss: 'SEC regulatory notices',
      coindeskRss: 'CoinDesk News',
      binanceAnnouncements: 'Binance announcements',
      binanceSquareNews: 'Binance Square News',
      okxLatestAnnouncements: 'OKX announcements',
      federalReserveRss: 'Federal Reserve press releases',
      cftcRss: 'CFTC regulatory notices'
    },
    sensitivity: {
      high: 'High',
      medium: 'Medium',
      low: 'Low'
    }
  }
} as const

function flattenTable(table: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof table === 'string') {
    out.set(prefix, table)
    return
  }
  if (table === null || typeof table !== 'object') return
  for (const [key, value] of Object.entries(table as Record<string, unknown>)) {
    flattenTable(value, prefix === '' ? key : `${prefix}.${key}`, out)
  }
}

const TABLES: Readonly<Record<BazaarTextLanguage, ReadonlyMap<string, string>>> = {
  'zh-CN': (() => {
    const map = new Map<string, string>()
    flattenTable(bazaarText['zh-CN'], '', map)
    return map
  })(),
  'en-US': (() => {
    const map = new Map<string, string>()
    flattenTable(bazaarText['en-US'], '', map)
    return map
  })()
}

export function fillBazaarTemplate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{([\w-]+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export function resolveBazaarText(
  language: BazaarTextLanguage,
  path: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = TABLES[language].get(path)
  if (template === undefined) return path
  return fillBazaarTemplate(template, params)
}

export function bazaarTextKeys(language: BazaarTextLanguage): ReadonlySet<string> {
  return new Set(TABLES[language].keys())
}
