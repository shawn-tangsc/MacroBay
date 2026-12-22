/**
 * 巳蛇 · 新闻编辑部（静态还原阶段，22:48 版）的中英两套界面文案。
 *
 * 键空间：`pages.weMedia.newsroom.*`，由 `productText` 汇总后经 `resolveText` 注入 capability 组件。
 * 内容数据（帖子标题/正文、候选正文、群名、id、时刻）不在本表；枚举/标签/模板/占位都走这里。
 * 静态阶段保留 22:48 设计原文（已去掉全部占位标记字样）；真实状态文案由数据接入阶段另改。
 */
export const newsroomText = {
  'zh-CN': {
    brand: {
      title: '巳蛇 · 新闻编辑部',
      badge: 'NEWSROOM',
      sub: '观潮 / MacroBay · 一单 11 棒发帖线'
    },
    pill: {
      busy: 'BUSY · 班组在动',
      source: 'publish-board · {published} 发 / {writing} 编'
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
      watchSuffix: '{n}：{action} · 下一步由巳蛇点名'
    },
    dispatch: {
      name: '小道童一卦',
      status: '调度中',
      groupOpening: '调度中 · 群已开，巳蛇【初判】中 → 初判后我加 苍鳞 + 墨鳞',
      materialRunning: '调度中 · 已加 苍鳞 + 墨鳞 · 苍鳞【素材单】进行中',
      wrapUp: '调度中 · 巳蛇【审标题】→ 过即本单完成 · 收口推送',
      snakeCall: '调度中 · 巳蛇点名 → 请 {who} 上【{step}】',
      handoff: '调度中 · {who} 交【{step}】→ 等巳蛇点名【{next}】'
    },
    crew: {
      title: '编辑部班组',
      count: '{n} 个工位 · 两列',
      live: '全员在忙',
      chainSuffix: ' · 本单 11 棒',
      statusBusy: '忙',
      glyph: { bai: '白', cang: '苍', qing: '青', mo: '墨', jin: '金', yin: '银' },
      post: { bai: '选题', cang: '素材', qing: '快讯', mo: '观点评论', jin: '盘口', yin: '深评' },
      desk: {
        bai: {
          status: ['选题中', '筛选题中', '比选题中'],
          labelA: '过题', labelB: '筛',
          lineA: '《{title}》', lineB: '值不值得发 · 已过 {n} 条 · 下一条《{title}》'
        },
        qing: {
          status: ['写快讯中', '压快讯中', '核快讯中'],
          labelA: '快讯', labelB: '压',
          lineA: '《{title}》', lineB: '先看数 · 压成三行快讯 · 第 {n} 遍'
        },
        jin: {
          status: ['盯盘口中', '算盘口中', '核读数中'],
          labelA: '盘口', labelB: '算',
          lineA: '《{title}》', lineB: '算给你看 · 对关键读数与盘口位置 · 第 {n} 遍'
        },
        yin: {
          status: ['写深评中', '翻旧账中', '理脉络中'],
          labelA: '深评', labelB: '理',
          lineA: '《{title}》', lineB: '把时间拉长看 · 翻旧账对前后脉络 · 第 {n} 段'
        }
      },
      chain: {
        cang: {
          submitStep: '正在交【{step}】',
          prep: '备素材中',
          organize: '整理素材中',
          thisStep: '【{step}】{action}',
          deliver: '素材单 → 巳蛇点名下一棒',
          rule: '交完即停，不往下派',
          handed: '【{step}】{n} · 交完即停',
          next: '初判后交【{step}】'
        },
        mo: {
          writingStep: '正在写【{step}】',
          finalCheck: '收尾核对中',
          prepareNext: '准备【{step}】',
          card: '素材／问题／受众与标的／传导／关键读数…',
          required: '痛点／痒点／爽点',
          outline: '单独一棒，不塞进开工卡',
          skeleton: '事实／为什么／观点／预判',
          handover: '交完即停，等巳蛇点名',
          finalTitle: '【标题】{title}',
          current: '{who}【{step}】',
          handed: '【{step}】{n}',
          nextStep: '【{step}】{action}'
        }
      },
      labels: {
        thisStep: '本棒', material: '素材', original: '原文', check: '核对', recheck: '再核',
        quote: '摘句', deliver: '交付', rule: '规则', handed: '已交', supplement: '补核',
        compare: '对照', currentStep: '当前棒', nextStep: '下一步', next: '下一棒',
        prep: '备稿', body: '本单正文', continuation: '续段', card: '卡面', required: '必填',
        outline: '大纲', skeleton: '骨架', continue: '续写', title: '标题', wrap: '收尾',
        sameOrder: '同单'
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
      materialSub: '苍鳞素材单 · 先积累',
      viewTitle: '候选观点',
      viewSub: '墨鳞三候选 · 待选',
      meta: '入库 {stored}/{total}',
      stateMaterial: '待选用',
      stateView: '待巳蛇选',
      stateReadNo: '初读不写',
      sourceLabel: '来源',
      sourceNone: '来源未记录',
      noMaterial: '素 {n}',
      noView: '观 {n}',
      provider: {
        label: '提供方',
        module: { who: '其他模块', kind: '模块提供' },
        agent: { who: '其他 agent', kind: '其他 agent 的分析结论' },
        hou: { who: '申猴', kind: '申猴抓到的新闻' },
        image: { who: '用户', kind: '用户在网上看到的图' },
        link: { who: '用户', kind: '用户在网上看到的博客链接' },
        user: { who: '用户', kind: '用户提供' }
      },
      intake: {
        label: '巳蛇初读',
        canWrite: '能不能写',
        validityValue: '有效期 {ttl}',
        validityLabel: '有效期',
        lifeLabel: '当前有效状态',
        firstReaderLabel: '初读者',
        firstReaderValue: '巳蛇 · 编辑部主任'
      },
      write: { yes: '可写', no: '不写' },
      validity: {
        '24h': '24 小时', '12h': '12 小时', '48h': '48 小时',
        '3d': '3 天', '7d': '7 天',
        nextData: '至下次数据公布', none: '不设'
      },
      life: { ok: '有效', soon: '将过期', gone: '已过期', no: '不入库' },
      ureq: {
        label: '用户口头要求',
        cardValue: '未记录用户口头要求',
        blockTitle: '用户随这条附上的要求',
        blockBody: '未记录用户口头要求'
      },
      detail: {
        kickerMaterial: '候选素材 · 详情 · 尚未成帖',
        kickerView: '候选观点 · 详情 · 尚未成帖',
        textTitleMaterial: '素材全文',
        textTitleView: '观点全文',
        position: '池内第 {n} / {total} 条',
        typeLabel: '类型',
        statusLabel: '状态',
        statusRejected: '初读判不写 · 不入库',
        statusStored: '已入库积累 · 尚未进入在编订单',
        intakeTitle: '巳蛇初读 · 落库前',
        flowDelivered: '提供方送达',
        flowFirstRead: '巳蛇初读',
        flowStore: '落库进候选池',
        flowReject: '判不写 · 不入库',
        flowExpire: '到期移出',
        intakeNoteMaterial: '素材落库前由巳蛇初读一次，判断能不能写、有效期多长；判不写的不入库，到期的移出候选池，避免库里无限积累。',
        intakeNoteView: '观点落库前由巳蛇初读一次，判断能不能写、有效期多长；判不写的不入库，到期的移出候选池，避免库里无限积累。',
        accumulationTitle: '积累说明',
        accumulationBody: '素材和观点先在候选池里积累，不来一条就写一篇；由巳蛇从池里挑进在编订单。提供方可以是其他模块、其他 agent 的分析结论、申猴抓到的新闻，或用户给的文字、网上看到的图和博客链接。',
        accumulationBack: '点在编订单或已发成帖，这里换回帖子详情。',
        mediaImageTitle: '图片预览',
        mediaImageLabel: '图片',
        mediaImageEmpty: '图片未提供',
        mediaLinkTitle: '原始链接',
        mediaLinkLabel: '链接',
        mediaLinkEmpty: '链接未提供'
      }
    },
    writing: {
      title: '在编订单',
      sub: 'writing · 标题正文为空的不编造',
      meta: '{n} 单 · 导出 {time}',
      rank: '编',
      kind: 'writing',
      words: '正文 {n} 字',
      titleEmpty: '（标题尚未写出）',
      idPrefix: 'id ',
      updatedPrefix: '更新 ',
      empty: '当前没有 writing 单'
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
      empty: '点选候选素材、候选观点、在编订单或已发成帖，查看详情',
      kickerWriting: '在编订单 · writing',
      kickerPublished: '已发成帖 · published',
      titleEmpty: '标题尚未写出',
      untitled: '（无标题）',
      chipWriting: 'writing',
      chipPublished: 'published',
      chipUpdated: '更新 {time}',
      chipId: 'id {id}',
      chipWords: '{n} 字',
      sectionBody: '正文',
      sectionBodyFinal: '正文（库内定稿）',
      sectionWriter: '写手字段',
      bodyEmpty: '库内该单标题与正文均为空。页面不编造内容，只显示状态与 id。',
      writerLine: '库内 writer 字段均为空，页面不把帖子署名到具体鳞。'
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
    pill: {
      busy: 'BUSY · crew active',
      source: 'publish-board · {published} published / {writing} drafting'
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
      watchSuffix: '{n}: {action} · Snake names the next step'
    },
    dispatch: {
      name: 'Daotong Yigua',
      status: 'Dispatching',
      groupOpening: 'Dispatching · Group opened; Snake is on [First review] → I add Canglin + Molin after that',
      materialRunning: 'Dispatching · Canglin + Molin added · Canglin is on [Material list]',
      wrapUp: 'Dispatching · Snake [Title review] → pass completes the post · wrap-up push',
      snakeCall: 'Dispatching · Snake calls → ask {who} to take [{step}]',
      handoff: 'Dispatching · {who} hands over [{step}] → waiting for Snake to call [{next}]'
    },
    crew: {
      title: 'Editorial crew',
      count: '{n} stations · two columns',
      live: 'All busy',
      chainSuffix: ' · this order · 11 steps',
      statusBusy: 'Busy',
      glyph: { bai: 'B', cang: 'C', qing: 'Q', mo: 'M', jin: 'J', yin: 'Y' },
      post: { bai: 'Topics', cang: 'Material', qing: 'Flash', mo: 'Commentary', jin: 'Order book', yin: 'Deep review' },
      desk: {
        bai: {
          status: ['Selecting topic', 'Filtering topics', 'Comparing topics'],
          labelA: 'Checked', labelB: 'Filter',
          lineA: '“{title}”', lineB: 'Worth posting? · {n} checked · next “{title}”'
        },
        qing: {
          status: ['Writing flash', 'Compressing flash', 'Checking flash'],
          labelA: 'Flash', labelB: 'Compress',
          lineA: '“{title}”', lineB: 'Numbers first · compress into three lines · pass {n}'
        },
        jin: {
          status: ['Watching book', 'Calculating book', 'Checking readings'],
          labelA: 'Book', labelB: 'Calc',
          lineA: '“{title}”', lineB: 'Show the math · key readings vs book position · pass {n}'
        },
        yin: {
          status: ['Writing review', 'Checking history', 'Tracing context'],
          labelA: 'Review', labelB: 'Sort',
          lineA: '“{title}”', lineB: 'Look across time · old records and context · part {n}'
        }
      },
      chain: {
        cang: {
          submitStep: 'Submitting [{step}]',
          prep: 'Preparing material',
          organize: 'Organising material',
          thisStep: '[{step}] {action}',
          deliver: 'Material list → Snake names the next step',
          rule: 'Stop after handing over; do not dispatch further',
          handed: '[{step}] {n} · stop after handing over',
          next: 'Hand in [{step}] after first review'
        },
        mo: {
          writingStep: 'Writing [{step}]',
          finalCheck: 'Final check',
          prepareNext: 'Preparing [{step}]',
          card: 'Material / question / audience & ticker / transmission / key readings…',
          required: 'Pain / itch / payoff',
          outline: 'Its own step, not inside the kickoff card',
          skeleton: 'Facts / why / view / prediction',
          handover: 'Stop after handing over; wait for Snake to call',
          finalTitle: '[Title] {title}',
          current: '{who} [{step}]',
          handed: '[{step}] {n}',
          nextStep: '[{step}] {action}'
        }
      },
      labels: {
        thisStep: 'This step', material: 'Material', original: 'Original', check: 'Check',
        recheck: 'Re-check', quote: 'Quote', deliver: 'Hand-off', rule: 'Rule',
        handed: 'Handed over', supplement: 'Extra check', compare: 'Cross-check',
        currentStep: 'Current step', nextStep: 'Next step', next: 'Next', prep: 'Draft prep',
        body: 'Order body', continuation: 'Next section', card: 'Card', required: 'Required',
        outline: 'Outline', skeleton: 'Skeleton', continue: 'Continue', title: 'Title',
        wrap: 'Wrap-up', sameOrder: 'Same order'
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
      materialSub: 'Canglin material list · accumulating',
      viewTitle: 'Candidate angles',
      viewSub: 'Molin three angles · awaiting selection',
      meta: 'Stored {stored}/{total}',
      stateMaterial: 'Awaiting use',
      stateView: "Awaiting Snake's pick",
      stateReadNo: 'Not writing',
      sourceLabel: 'Source',
      sourceNone: 'Source not recorded',
      noMaterial: 'M {n}',
      noView: 'V {n}',
      provider: {
        label: 'Provider',
        module: { who: 'Other module', kind: 'Module submission' },
        agent: { who: 'Other agent', kind: 'Analysis by another agent' },
        hou: { who: 'Monkey', kind: 'News gathered by Monkey' },
        image: { who: 'User', kind: 'Image the user found online' },
        link: { who: 'User', kind: 'Blog link the user found online' },
        user: { who: 'User', kind: 'Provided by the user' }
      },
      intake: {
        label: 'Snake first read',
        canWrite: 'Can write?',
        validityValue: 'Valid for {ttl}',
        validityLabel: 'Valid for',
        lifeLabel: 'Current validity',
        firstReaderLabel: 'First reader',
        firstReaderValue: 'Snake · Editor-in-Chief'
      },
      write: { yes: 'Writable', no: 'Do not write' },
      validity: {
        '24h': '24 hours', '12h': '12 hours', '48h': '48 hours',
        '3d': '3 days', '7d': '7 days',
        nextData: 'Until next data release', none: 'Not set'
      },
      life: { ok: 'Valid', soon: 'Expiring soon', gone: 'Expired', no: 'Not stored' },
      ureq: {
        label: 'User verbal request',
        cardValue: 'No user request recorded',
        blockTitle: 'Request attached to this item',
        blockBody: 'No user request recorded'
      },
      detail: {
        kickerMaterial: 'Candidate material · Details · not yet a post',
        kickerView: 'Candidate angle · Details · not yet a post',
        textTitleMaterial: 'Full material text',
        textTitleView: 'Full angle text',
        position: 'Item {n} / {total} in the pool',
        typeLabel: 'Type',
        statusLabel: 'Status',
        statusRejected: 'First read: do not write · not stored',
        statusStored: 'Stored in the pool · not yet picked for an order',
        intakeTitle: 'Snake first read · before storing',
        flowDelivered: 'Provider delivers',
        flowFirstRead: 'Snake first read',
        flowStore: 'Stored in the candidate pool',
        flowReject: 'Do not write · not stored',
        flowExpire: 'Removed on expiry',
        intakeNoteMaterial: 'Before material is stored, Snake reads it once to decide whether it can be written and for how long; items judged not writable are not stored, and expired items leave the candidate pool so the library does not grow without bound.',
        intakeNoteView: 'Before an angle is stored, Snake reads it once to decide whether it can be written and for how long; items judged not writable are not stored, and expired items leave the candidate pool so the library does not grow without bound.',
        accumulationTitle: 'How the pool accumulates',
        accumulationBody: 'Material and angles accumulate in the candidate pool first, instead of writing a post for every incoming item; Snake picks from the pool into a drafting order. Providers can be other modules, another agent’s analysis, news gathered by Monkey, or text, images, and blog links provided by the user.',
        accumulationBack: 'Select a drafting or published post to switch back to its details.',
        mediaImageTitle: 'Image preview',
        mediaImageLabel: 'Image',
        mediaImageEmpty: 'No image provided',
        mediaLinkTitle: 'Original link',
        mediaLinkLabel: 'Link',
        mediaLinkEmpty: 'No link provided'
      }
    },
    writing: {
      title: 'Drafting',
      sub: 'writing · blank titles and bodies are not invented',
      meta: '{n} posts · exported {time}',
      rank: 'D',
      kind: 'writing',
      words: 'Body {n} chars',
      titleEmpty: '(Title not written yet)',
      idPrefix: 'id ',
      updatedPrefix: 'Updated ',
      empty: 'No writing posts right now'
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
      empty: 'Select a candidate material item, a candidate angle, a drafting post, or a published post to see details',
      kickerWriting: 'Drafting · writing',
      kickerPublished: 'Published · published',
      titleEmpty: 'Title not written yet',
      untitled: '(Untitled)',
      chipWriting: 'writing',
      chipPublished: 'published',
      chipUpdated: 'Updated {time}',
      chipId: 'id {id}',
      chipWords: '{n} chars',
      sectionBody: 'Body',
      sectionBodyFinal: 'Body (final copy)',
      sectionWriter: 'Writer field',
      bodyEmpty: 'The title and body of this post are both empty. The page does not invent content; it shows only the status and id.',
      writerLine: 'The writer field is empty in the library; the page does not attribute the post to a specific Lin.'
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
