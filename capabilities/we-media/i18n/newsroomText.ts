/**
 * 巳蛇 · 新闻编辑部（S1 真实数据阶段）的中英两套界面文案。
 *
 * 键空间：`pages.weMedia.newsroom.*`，由 `productText` 汇总后经 `resolveText` 注入 capability 组件。
 * 内容数据（帖子标题/正文、候选正文、群名、id、时刻）不在本表；枚举/标签/模板都走这里。
 */
export const newsroomText = {
  'zh-CN': {
    brand: {
      title: '巳蛇 · 新闻编辑部',
      badge: 'NEWSROOM',
      sub: '观潮 / MacroBay · 一单 11 棒发帖线'
    },
    loading: '加载中…',
    dash: '—',
    action: {
      retryRun: '重试读取运行状态'
    },
    pill: {
      busy: 'BUSY · {n} 单在跑',
      idle: 'IDLE · 班组待命',
      runUnavailable: '运行状态读不到',
      source: '发帖库 · {published} 已发 / {drafting} 在编',
      sourceUnavailable: '发帖库 · 读不到'
    },
    stepNo: '{n}/{total}',
    role: {
      snake: '巳蛇', cang: '苍鳞', mo: '墨鳞',
      bai: '白鳞', qing: '青鳞', jin: '金鳞', yin: '银鳞', daotong: '小道童一卦'
    },
    handoff: {
      step: '【{step}】{n}',
      next: '下一棒 → {who}【{step}】',
      done: '收口推送 · 本单完成'
    },
    editor: {
      snakePrefix: '正在审拍 ',
      snakeSuffix: '{n}：{action}',
      watchPrefix: '盯单 ',
      watchBold: '{who}【{step}】',
      watchSuffix: '{n}：{action} · 下一步由巳蛇点名',
      idle: '待命中 · 没有运行中的单',
      runUnavailable: '读不到运行记录',
      currentStepMissing: '有运行中的单 · 当前棒未记录'
    },
    dispatch: {
      name: '小道童一卦',
      status: '调度中',
      statusIdle: '待命',
      statusUnavailable: '状态读不到',
      idleLine: '待命中 · 没有运行中的单',
      unavailableLine: '读不到调度记录',
      currentStepMissingLine: '调度中 · 当前棒未记录',
      groupOpening: '调度中 · 群已开，巳蛇【初判】中 → 初判后我加 苍鳞 + 墨鳞',
      materialRunning: '调度中 · 已加 苍鳞 + 墨鳞 · 苍鳞【素材单】进行中',
      wrapUp: '调度中 · 巳蛇【审标题】→ 过即本单完成 · 收口推送',
      snakeCall: '调度中 · 巳蛇点名 → 请 {who} 上【{step}】',
      handoff: '调度中 · {who} 交【{step}】→ 等巳蛇点名【{next}】'
    },
    crew: {
      title: '编辑部班组',
      count: '{n} 个工位 · 两列',
      liveBusy: '{n} 个工位在忙',
      liveIdle: '待命中',
      liveUnavailable: '状态读不到',
      chainSuffix: ' · 本单 11 棒',
      statusBusy: '忙',
      statusIdle: '待命',
      post: { bai: '选题', cang: '素材', qing: '快讯', mo: '观点评论', jin: '盘口', yin: '深评' },
      labels: {
        sameOrder: '本单',
        thisStep: '本棒'
      }
    },
    steps: {
      initial: { name: '初判', action: '定值不值发、挑版面与身份' },
      material: { name: '素材单', action: '交干净素材单' },
      candidates: { name: '三候选', action: '交三个观点候选' },
      pickView: { name: '选观点', action: '拍板用哪一个观点' },
      kickoff: { name: '开工卡', action: '填开工卡 14 项' },
      outline: { name: '逻辑大纲', action: '单独交逻辑大纲' },
      reviewCard: { name: '审卡', action: '审卡与大纲，过/不过' },
      body: { name: '正文', action: '按母本写正文' },
      reviewBody: { name: '审正文', action: '审感情与事实，过/不过' },
      title: { name: '标题', action: '定标题' },
      reviewTitle: { name: '审标题', action: '终审标题，过即收口' }
    },
    pool: {
      materialTitle: '候选素材',
      materialSub: '先积累 · 待选用',
      viewTitle: '候选观点',
      viewSub: '先积累 · 待巳蛇选',
      notConnected: '候选数据暂未接入，接入后显示'
    },
    writing: {
      title: '在编订单',
      sub: 'drafting · 标题正文为空的不编造',
      meta: '{n} 单 · 最新 {time}',
      rank: '编',
      kind: 'drafting',
      words: '正文 {n} 字',
      titleEmpty: '（标题尚未写出）',
      idPrefix: 'id ',
      updatedPrefix: '更新 ',
      empty: '当前没有 drafting 单'
    },
    published: {
      title: '已发成帖',
      sub: '按更新时间 · 新 → 旧',
      meta: '{n} 篇 · 最新 {time}',
      badge: '已发',
      words: '{n} 字',
      untitled: '（无标题）',
      daysep: '{year} 年 {month} 月 {day} 日',
      empty: '还没有已发成帖'
    },
    detail: {
      empty: '点选在编订单或已发成帖，查看详情',
      kickerWriting: '在编订单 · drafting',
      kickerPublished: '已发成帖 · published',
      titleEmpty: '标题尚未写出',
      untitled: '（无标题）',
      chipWriting: 'drafting',
      chipPublished: 'published',
      chipUpdated: '更新 {time}',
      chipId: 'id {id}',
      chipWords: '{n} 字',
      sectionBody: '正文',
      sectionBodyFinal: '正文（库内定稿）',
      sectionWriter: '写手字段',
      bodyEmpty: '这一单的标题和正文都还没有，只显示状态与 id。',
      bodyEmptyBody: '这一单还没有正文。',
      writerLine: '这一单没有记录写手。',
      writerValue: '记录写手：{name}',
      listError: '这次没读到发帖记录',
      detailError: '这一单的详情这次没读到'
    },
    flow: {
      title: '巳蛇编辑部 · 一单 11 棒（顺序固定）',
      sid: '【{step}】'
    }
  },
  'en-US': {
    brand: {
      title: 'Snake · Newsroom',
      badge: 'NEWSROOM',
      sub: 'MacroBay · 11-step post pipeline'
    },
    loading: 'Loading…',
    dash: '—',
    action: {
      retryRun: 'Retry reading run status'
    },
    pill: {
      busy: 'BUSY · {n} running',
      idle: 'IDLE · crew standing by',
      runUnavailable: 'Run status unavailable',
      source: 'Post library · {published} published / {drafting} drafting',
      sourceUnavailable: 'Post library · unavailable'
    },
    stepNo: '{n}/{total}',
    role: {
      snake: 'Snake', cang: 'Canglin', mo: 'Molin',
      bai: 'Bailin', qing: 'Qinglin', jin: 'Jinlin', yin: 'Yinlin', daotong: 'Daotong Yigua'
    },
    handoff: {
      step: '[{step}] {n}',
      next: 'Next → {who} [{step}]',
      done: 'Wrap-up push · post complete'
    },
    editor: {
      snakePrefix: 'Reviewing ',
      snakeSuffix: '{n}: {action}',
      watchPrefix: 'Watching ',
      watchBold: '{who} [{step}]',
      watchSuffix: '{n}: {action} · Snake names the next step',
      idle: 'Standing by · no order running',
      runUnavailable: 'Run records unavailable',
      currentStepMissing: 'Running orders · current step not recorded'
    },
    dispatch: {
      name: 'Daotong Yigua',
      status: 'Dispatching',
      statusIdle: 'Standing by',
      statusUnavailable: 'Status unavailable',
      idleLine: 'Standing by · no order running',
      unavailableLine: 'Dispatch records unavailable',
      currentStepMissingLine: 'Dispatching · current step not recorded',
      groupOpening: 'Dispatching · Group opened; Snake is on [First review] → I add Canglin + Molin after that',
      materialRunning: 'Dispatching · Canglin + Molin added · Canglin is on [Material list]',
      wrapUp: 'Dispatching · Snake [Title review] → pass completes the post · wrap-up push',
      snakeCall: 'Dispatching · Snake calls → ask {who} to take [{step}]',
      handoff: 'Dispatching · {who} hands over [{step}] → waiting for Snake to call [{next}]'
    },
    crew: {
      title: 'Editorial crew',
      count: '{n} stations · two columns',
      liveBusy: '{n} stations active',
      liveIdle: 'Standing by',
      liveUnavailable: 'Status unavailable',
      chainSuffix: ' · this order · 11 steps',
      statusBusy: 'Busy',
      statusIdle: 'Standing by',
      post: { bai: 'Topics', cang: 'Material', qing: 'Flash', mo: 'Commentary', jin: 'Order book', yin: 'Deep review' },
      labels: {
        sameOrder: 'This order',
        thisStep: 'This step'
      }
    },
    steps: {
      initial: { name: 'First review', action: 'Decide whether it is worth posting; pick layout and identity' },
      material: { name: 'Material list', action: 'Hand in a clean material list' },
      candidates: { name: 'Three angles', action: 'Hand in three angle candidates' },
      pickView: { name: 'Pick angle', action: 'Pick the angle to use' },
      kickoff: { name: 'Kickoff card', action: 'Fill the 14 kickoff-card fields' },
      outline: { name: 'Logic outline', action: 'Hand in the logic outline separately' },
      reviewCard: { name: 'Card review', action: 'Review card and outline; pass or fail' },
      body: { name: 'Body', action: 'Write the body from the master draft' },
      reviewBody: { name: 'Body review', action: 'Review emotion and facts; pass or fail' },
      title: { name: 'Title', action: 'Set the title' },
      reviewTitle: { name: 'Title review', action: 'Final title review; pass closes the order' }
    },
    pool: {
      materialTitle: 'Candidate material',
      materialSub: 'Accumulated · awaiting selection',
      viewTitle: 'Candidate angles',
      viewSub: "Accumulated · awaiting Snake's pick",
      notConnected: "Candidate data isn't connected yet; it will show here once connected."
    },
    writing: {
      title: 'Drafting',
      sub: 'drafting · blank titles and bodies are not invented',
      meta: '{n} posts · latest {time}',
      rank: 'D',
      kind: 'drafting',
      words: 'Body {n} chars',
      titleEmpty: '(Title not written yet)',
      idPrefix: 'id ',
      updatedPrefix: 'Updated ',
      empty: 'No drafting posts right now'
    },
    published: {
      title: 'Published',
      sub: 'By update time · newest → oldest',
      meta: '{n} posts · latest {time}',
      badge: 'Published',
      words: '{n} chars',
      untitled: '(Untitled)',
      daysep: '{month}/{day}/{year}',
      empty: 'No published posts yet'
    },
    detail: {
      empty: 'Select a drafting or published post to see details',
      kickerWriting: 'Drafting · drafting',
      kickerPublished: 'Published · published',
      titleEmpty: 'Title not written yet',
      untitled: '(Untitled)',
      chipWriting: 'drafting',
      chipPublished: 'published',
      chipUpdated: 'Updated {time}',
      chipId: 'id {id}',
      chipWords: '{n} chars',
      sectionBody: 'Body',
      sectionBodyFinal: 'Body (final copy)',
      sectionWriter: 'Writer field',
      bodyEmpty: 'No title or body yet; only the status and id are shown.',
      bodyEmptyBody: 'No body yet.',
      writerLine: 'No writer is recorded for this post.',
      writerValue: 'Recorded writer: {name}',
      listError: "Couldn't read post records",
      detailError: "Couldn't read this post's details"
    },
    flow: {
      title: 'Snake Newsroom · 11 steps per order (fixed order)',
      sid: '[{step}]'
    }
  }
} as const

export type NewsroomTextLanguage = 'zh-CN' | 'en-US'

function flattenNewsroomText(node: unknown, prefix: string, into: Map<string, string>): void {
  if (typeof node === 'string') {
    into.set(prefix, node)
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => flattenNewsroomText(item, `${prefix}.${index}`, into))
    return
  }
  if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flattenNewsroomText(value, prefix === '' ? key : `${prefix}.${key}`, into)
    }
  }
}

const NEWSROOM_TABLES: Record<NewsroomTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': (() => { const map = new Map<string, string>(); flattenNewsroomText(newsroomText['zh-CN'], '', map); return map })(),
  'en-US': (() => { const map = new Map<string, string>(); flattenNewsroomText(newsroomText['en-US'], '', map); return map })()
}

export function newsroomTextKeys(language: NewsroomTextLanguage): ReadonlySet<string> {
  return new Set(NEWSROOM_TABLES[language].keys())
}

function formatNewsroomText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

/** 按点分路径查本表；未知键返回空串（不回退成键名），与产品/平台文案解析同一口径。 */
export function resolveNewsroomText(
  language: NewsroomTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = NEWSROOM_TABLES[language]
  if (table === undefined) return ''
  const template = table.get(key) ?? ''
  if (template === '') return ''
  return formatNewsroomText(template, params)
}
