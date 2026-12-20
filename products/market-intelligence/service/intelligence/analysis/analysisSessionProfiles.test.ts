import { describe, expect, it } from 'vitest'

import { calendarEventProfile, fearGreedProfile, marketStateProfile, positioningProfile, sessionOpenProfile, sessionProfileIdOf } from '../analysis-runtime/analysisSessionProfiles'
import { analysisModelVocabulary } from '../analysis-runtime/analysisModelVocabulary'
import { readableAnalysisName } from '@capabilities/briefing/browser'

/**
 * 每档一份配置（用户 2026-12-06 23:0x）：问题集由各模块线出规格，框架只读配置。
 * 这里钉住三档的**形状**：问数、骨架问、四段映射、动作/芯片指针、要不要账本触发读数。
 */
describe('档位配置', () => {
  it('盘口：五问，前两问骨架，四段按读者顺序', () => {
    expect(sessionOpenProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'expectation', 'plan', 'chip'])
    expect(sessionOpenProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous', 'judgement'])
    // 顺序与 skill 一致：过去 8 小时 → 原因 → 后面 8 小时 → 动作（2026-12-09 修正）。
    expect(sessionOpenProfile.narrative.sections.map(s => s.key)).toEqual(['previous', 'judgement', 'expectation', 'plan'])
    expect(sessionOpenProfile.triggerBrief).toBeUndefined()
  })

  /**
   * 用户 2026-12-09 09:5x（辰龙两笔真机失败）：判断那一问只给了持仓/费率/ETF/恐惧贪婪/偏斜，
   * **没有价格窗口**——模型想说「这波上涨由空头回补带动」，只能从第一问借 `2.28%`，
   * 而当时校验按单问切片比对，于是真数被判成编造。
   * 这一问本来就要说「由什么带动」，价格必须自己看得见。
   */
  it('盘口第二问自己带价格窗口：讲「这波由什么带动」不能只给持仓', () => {
    const judgement = sessionOpenProfile.questions.find(question => question.id === 'judgement')
    const metrics = judgement?.metrics ?? []
    expect(metrics).toContain('price-return-8h')
    expect(metrics).toContain('price-return-24h')
    expect(metrics).toContain('relative-return-2h')
    // 持仓与费率仍在（它们是「由什么带动」的另一半），不是被替换掉。
    expect(metrics).toContain('open-interest-change-24h-pct')
    expect(metrics).toContain('funding-rate-percent')
  })

  it('发布解读：七问，传导与定价合成一段', () => {
    expect(calendarEventProfile.questions).toHaveLength(7)
    expect(calendarEventProfile.narrative.sections.find(s => s.key === 'expectation')?.from).toEqual(['transmission', 'pricing'])
    expect(calendarEventProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['event', 'variables'])
  })

  /**
   * 用户 2026-12-09「类似的情况还有没有」：判据是**这一问的问句要点名什么，就必须在自己的切片里看到**。
   * 寅虎第二问问句的第一路就是「指数」，可白名单里只有偏斜/费率/ETF/稳定币/舆情——模型只能从上一问借。
   */
  it('寅虎第二问自己带指数与档位：问句第一路就是「指数」', () => {
    const judgement = fearGreedProfile.questions.find(question => question.id === 'judgement')
    const metrics = judgement?.metrics ?? []
    expect(metrics).toContain('fear-greed-index')
    expect(metrics).toContain('fear-greed-band')
    // 另外五路仍在，不是替换掉。
    for (const metric of ['option-skew-risk-reversal-points', 'funding-rate-percent', 'etf-net-flow-usd', 'current-usd', 'news-sentiment']) {
      expect(metrics).toContain(metric)
    }
  })

  /**
   * 子鼠：前两问骨架、性质只读账本触发读数。
   *
   * 问数与正文分配按**现行**设计：八问（含 `conclusion` 收束与 `report` 报道），而读者看到的
   * 只有那一篇报道（用户 2026-12-14「让子鼠以简短的高效的方式，总结一篇报道，发出来」）——
   * 正文 `previous ← report`，其余三段留空（档位 `quiet`，渲染层跳过而不写缺口）。
   */
  it('市场状态：八问、骨架是「谁在一起动」与「结构」、白名单逐条都能译成人话', () => {
    expect(marketStateProfile.questions.map(q => q.id)).toEqual([
      'move', 'nature', 'sync', 'watch', 'chip', 'conclusion', 'plan', 'report'
    ])
    // `report` 也是 fatal：报道那一问没有答案，读者就没有正文可读（不是可以跳过的一段）。
    expect(marketStateProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['move', 'nature', 'report'])
    expect(marketStateProfile.narrative.sections).toEqual([
      // 读者只看报道：七问是思考链，拼给读者的只有收束那一问。
      { key: 'previous', from: ['report'] },
      { key: 'judgement', from: [] },
      { key: 'expectation', from: [] },
      { key: 'plan', from: [] }
    ])
    expect(marketStateProfile.planQuestionId).toBe('plan')
    expect(marketStateProfile.chipQuestionId).toBe('chip')
    // 触发现已覆盖子鼠（2026-12-07 用户要求「触发也要说明刚刚发生了什么」）：读数进第一问。
    expect(marketStateProfile.triggerBrief).toBe(true)
    expect(marketStateProfile.triggerBriefQuestionIds).toEqual(['move'])
    for (const id of ['plan', 'chip'] as const) {
      expect(marketStateProfile.questions.find(q => q.id === id)?.metrics).toEqual([])
    }
    // 白名单是规格 §一 逐条给的：长度与首项钉住，防止被「顺手统一」成别的窗口。
    expect(marketStateProfile.questions.find(q => q.id === 'move')?.metrics).toEqual([
      'price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'gold-price-usd-oz'
    ])
    // 共振版：结构看 2 小时 / 8 小时（15 分钟容易只是噪声），不再带利率（那归辰龙）。
    expect(marketStateProfile.questions.find(q => q.id === 'nature')?.metrics).toEqual([
      'price-return-2h', 'price-return-8h', 'dollar-index-return-1h', 'dollar-index-return-4h', 'relative-return-2h'
    ])
    // 越界的读数不许进来：持仓线与日历线的指标一个都不在这档。
    const allMetrics = marketStateProfile.questions.flatMap(question => question.metrics)
    for (const outOfScope of ['funding-rate-percent', 'open-interest-change-24h-pct', 'scheduled-at', 'event-name', 'importance']) {
      expect(allMetrics).not.toContain(outOfScope)
    }
    // 三腿规则与低置信度约束必须出现在题面里（这是口径，不是句式校验）。
    const moveText = marketStateProfile.questions.find(q => q.id === 'move')!.zh
    // 「第一句不许出现任何数字」那条已不在题面：2026-12-14 起正文由收束后的报道那一问承担，
    // move 现在管的是「谁在动」+ 缺口清单只出现一次。断现行口径，不再追旧句子。
    expect(moveText).toContain('只在开头说这一次')
    const natureText = marketStateProfile.questions.find(q => q.id === 'nature')!.zh
    const planText = marketStateProfile.questions.find(q => q.id === 'plan')!.zh
    expect(moveText).toContain('不许把「这次没给到我」说成「市场上没有读数」')
    expect(natureText).toContain('至少三条腿有读数')
    // skill 的分析方式是「再问这波是异动还是延续」，题面必须接住（用户 2026-12-09 拍板：
    // 加进 nature，不加第七问）——否则 2 小时 / 8 小时读数给了，模型不知道要答这个。
    expect(natureText).toContain('异动')
    expect(natureText).toContain('延续')
    // 中英必须是同一道题：三条腿规则只许出现在 nature 一边，第一问两边都要写「没给到 ≠ 市场没有」。
    const moveEn = marketStateProfile.questions.find(q => q.id === 'move')!.en
    const natureEn = marketStateProfile.questions.find(q => q.id === 'nature')!.en
    expect(moveEn).not.toContain('resonance')
    expect(natureEn).toContain('resonance')
    expect(moveEn).toContain('not given to me this time')
    // 芯片只问方向：英文题面不再要一个读者看不到的 confidence（中文早已去掉）。
    const chipEn = marketStateProfile.questions.find(q => q.id === 'chip')!.en
    expect(chipEn).not.toContain('confidence')
    expect(chipEn).toContain('方向：偏多/偏空/震荡')
    // 「依据是这几条读数」这种引导词作废（用户 2026-12-07）：直接讲下去，段首不做名词标签。
    expect(natureText).toContain('看的是这几条读数')
    expect(natureText).not.toContain('依据是')
    // 置信度已从读者可见处去掉（用户 2026-12-07）：「低置信度只许观望」那条约束没有输入了，
    // 题面里一个字都不许再提，否则模型要为一个读者不看、也没有的字段写东西。
    expect(planText).not.toContain('置信度')
    // 题面与正文只用读者说法（用户 2026-12-07/08）：内部词一个都不许出现在问句里。
    // **连禁令都不写**——禁令本身就是在把词塞给模型（用户：「你不告诉他，他能这么写吗？」）。
    /**
     * **工具名不算内部词**（Chief 2026-12-15，同 `analysisSessionProfilesMarketState.test.ts`）：
     * 题面是给模型看的，「跨资产快照」「宏观快照」是它要调用的工具名，先剔掉再查内部说法。
     */
    const TOOL_NAMES = ['跨资产快照', '宏观快照']
    for (const question of marketStateProfile.questions) {
      const asked = TOOL_NAMES.reduce((text, name) => text.split(name).join(''), question.zh)
      for (const internal of ['这一拍', '上一拍', '本拍', '切片', '快照', '触发']) {
        // 报错只说问的 id 与第几个词，**不把问句贴出来**，免得错误信息本身又在示范。
        expect(asked, `${question.id} 含禁用词 #${['这一拍', '上一拍', '本拍', '切片', '快照', '触发'].indexOf(internal)}`).not.toContain(internal)
      }
    }
  })

  /**
   * 「写不存在即红」：白名单里的每个 metric 都要在词表里有一条人话名。
   * 写错一个的名字不会报错——那一问只会切出 0 条读数、变成一句缺口，而缺口看起来像「今天没数据」。
   */
  it('市场状态：白名单里没有写不出来的 metric', () => {
    for (const question of marketStateProfile.questions) {
      for (const metric of question.metrics) {
        expect(readableAnalysisName(analysisModelVocabulary, 'metric', metric), `${question.id} 的 ${metric} 没有可读名`)
          .not.toBe(metric)
      }
    }
  })

  it('按生肖选配置，认不出就不走多轮', () => {
    expect(sessionProfileIdOf('scheduledOpen')).toBe('session-open')
    expect(sessionProfileIdOf('macro-calendar')).toBe('calendar-event')
    expect(sessionProfileIdOf('market-state')).toBe('market-state')
    // fear-greed / open-interest 在接虎与狗之后各自有了配置（见下面「虎 / 狗两档」）。
    expect(sessionProfileIdOf('fear-greed')).toBe('fear-greed')
    expect(sessionProfileIdOf(undefined)).toBeUndefined()
  })
})

/**
 * 寅虎（恐惧贪婪）与戌狗（永续持仓与费率）两档配置（两条线 2026-12-06 规格）。
 * 只核**配置形状**：问数、骨架、四段映射、不带数的问、时间轴取句。
 */
describe('虎 / 狗两档', () => {
  /**
   * 寅虎 2026-12-07 改成「四层看情绪」六问（用户定：没读的都要读）。
   * 这里钉的是**读取范围**：哪一层读哪些数、哪几问不带数、只有第 1 问是骨架。
   */
  it('寅虎：六问按四层，只有第一问是骨架，多路证据与价格印证合成一段', () => {
    // 芯片在动作之前：动作那问要看得见置信度，才写得出「低置信度只许观望」。
    expect(fearGreedProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'divergence', 'expectation', 'chip', 'plan'])
    expect(fearGreedProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous'])
    // ①水平与变化 + ②时间结构（档位 / 上一档 / 变化点数 / 档内天数 / 分位与基数）。
    expect(fearGreedProfile.questions.find(q => q.id === 'previous')?.metrics).toEqual([
      'fear-greed-index', 'fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points',
      'fear-greed-band-streak-days', 'fear-greed-percentile', 'fear-greed-percentile-basis-days'
    ])
    // ③六路证据：**指数与档位是第一路**（问句点了它的名，见上面那条用例），
    // 再加偏斜三项、费率、ETF 当日与 5 日、稳定币、舆情。
    expect(fearGreedProfile.questions.find(q => q.id === 'judgement')?.metrics).toEqual([
      'fear-greed-index', 'fear-greed-band',
      'option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days',
      'funding-rate-percent', 'etf-net-flow-usd', 'etf-net-flow-5d-usd',
      'current-usd', 'change-1d-usd', 'news-sentiment'
    ])
    // ④价格印证：只两条窗口。
    expect(fearGreedProfile.questions.find(q => q.id === 'divergence')?.metrics).toEqual(['price-return-24h', 'price-return-3d'])
    for (const id of ['expectation', 'plan', 'chip'] as const) expect(fearGreedProfile.questions.find(q => q.id === id)?.metrics).toEqual([])
    expect(fearGreedProfile.narrative.sections.find(s => s.key === 'judgement')?.from).toEqual(['judgement', 'divergence'])
    // 每问都带族名：读数一条没切到时写具名缺口，不在渲染处另写一句。
    for (const id of ['previous', 'judgement', 'divergence'] as const) {
      expect(fearGreedProfile.questions.find(q => q.id === id)?.family).toBeDefined()
    }
    // 时间轴与推送首行取第 1 问（水平与变化），不是动作句。
    expect(fearGreedProfile.summaryFrom).toBe('previous')
    // 触发读数进第一问（「刚刚发生了什么」）；阈值本身不进正文（`analysisTriggerBrief` 不配阈值）。
    expect(fearGreedProfile.triggerBrief).toBe(true)
    expect(fearGreedProfile.triggerBriefQuestionIds).toEqual(['previous'])
    // 动作固定收尾：四段里 plan 仍最后（顺序不许动），且题面点明它是最后一段的操作建议。
    expect(fearGreedProfile.narrative.sections.map(section => section.key)).toEqual(['previous', 'judgement', 'expectation', 'plan'])
    const plan = fearGreedProfile.questions.find(question => question.id === 'plan')!
    expect(plan.zh).toContain('全文最后一段')
    // 同上：置信度去掉后，这两条约束没有输入，题面里不再出现。
    expect(plan.zh).not.toContain('置信度')
    expect(plan.zh).toContain('只写动作')
    // 判断段：自然接续 + 名词标签禁令（用户 2026-12-07 真机「依据是：指数 6 分…」）。
    const expectation = fearGreedProfile.questions.find(question => question.id === 'expectation')!
    expect(expectation.zh).toContain('自然接续')
    expect(expectation.zh).toContain('不许出现「依据：」')
    expect(expectation.zh).toContain('只列条件不给判断')
    expect(fearGreedProfile.narrative.labels).toBe('fear-greed')
  })

  it('戌狗：六问，前两问骨架，费率一段只含费率、环境与盯什么合成一段', () => {
    expect(positioningProfile.questions.map(q => q.id)).toEqual(['previous', 'judgement', 'transmission', 'expectation', 'plan', 'chip'])
    expect(positioningProfile.questions.filter(q => q.fatal).map(q => q.id)).toEqual(['previous', 'judgement'])
    // 用户 2026-12-07 定稿：与持仓同向/背离归第一段（持仓×价格），费率段只讲费率；
    // 环境（资金面/宏观/情绪）与「接下来盯什么」合成一段。
    expect(positioningProfile.narrative.sections.find(s => s.key === 'judgement')?.from).toEqual(['judgement'])
    expect(positioningProfile.narrative.sections.find(s => s.key === 'expectation')?.from).toEqual(['transmission', 'expectation'])
    for (const id of ['expectation', 'plan', 'chip'] as const) {
      expect(positioningProfile.questions.find(q => q.id === id)?.metrics).toEqual([])
    }
    expect(positioningProfile.narrative.labels).toBe('positioning')
  })

  it('两档都按生肖选得到配置，别的生肖仍不走多轮', () => {
    expect(sessionProfileIdOf('fear-greed')).toBe('fear-greed')
    expect(sessionProfileIdOf('open-interest')).toBe('positioning')
    expect(sessionProfileIdOf('news-sentiment')).toBeUndefined()
  })
})
