/**
 * 本次导读那一段。**只放这一节**：别的来源的 profile 一个字都不许混进来。
 *
 * fail-closed 的边界在这里收窄过：路由返回 undefined（来源未知）根本不调用它；能走到这里的
 * 只有「路由给了档」。正文为空＝编译期常量缺了这一份，属于装配错误——抛，不退回骨架。
 */
export type AnalysisProfileSectionLabels = Readonly<Partial<Record<
  'triggerMacro' | 'triggerSentiment' | 'holdings' | 'funding',
  string
>>>

const defaultProfileSectionLabels: Readonly<Record<'triggerMacro' | 'triggerSentiment' | 'holdings' | 'funding', string>> = {
  triggerMacro: '事件',
  triggerSentiment: '消息',
  holdings: '仓位',
  funding: '读数'
}

export function renderAnalysisProfileSection(
  profile: Readonly<{ id: string; text: string }>,
  labels?: AnalysisProfileSectionLabels
): string {
  const id = profile.id.trim()
  const text = profile.text.trim()
  if (id.length === 0 || text.length === 0) throw new Error('analysis-profile-text-missing')
  const words = { ...defaultProfileSectionLabels, ...labels }
  return `本次导读（${id}）：以下这一节是本次触发来源**自己的写法**，与其它来源的导读无关，不要混用。\n`
    + '正文按这一节的「必答问题」组织顺序与详略，不要退回成通用的行情综述；'
    + `第一句先说本次的**触发物**（${words.triggerMacro}：哪个指标、实际值多少；${words.triggerSentiment}：哪条新闻；市场状态：哪条腿动了、读数多少），`
    + '不要一开口就谈资金面。\n'
    + text
    /**
     * 首句长度（2026-12-01 用户「怎么还有...？？？」的根因）：
     *
     * 推送正文取到第一个句号为止。模型把整段用「；」串成一句时，那一句就 300 多字，界面上必然被
     * 兜底截断、尾巴挂「…」。抬高上限只是把问题往后推（40→90→120→300 已经抬了三次），
     * 所以约束落在**怎么写**上：首句必须短、必须是一句完整的话。
     */
    + '\n**第一句要短**：中文 ≤60 字、英文 ≤30 词，必须是一句完整的话、以句号结束；'
    + '只讲「我发现了什么、为什么现在值得说」，不塞读数清单。'
    + '读数、传导、判断、动作**各起新句**——不许用「；」把整段连成一句，手机上看就是一大坨。'
    + '\n写法：第一句是你**刚发现了什么**（触发物 + 为什么现在值得说），不是「数据显示」「综合来看」；'
    + '接着必须落到**对读者意味着什么**（方向、仓位含义、该盯什么）；'
    + '最后给出**什么时候算我错**（失效条件写进结构化的 invalidation，不要在正文里含糊）。'
    + '用第一人称、口语、有紧迫感，句子长短不齐；但每个数字仍要有出处，不确定就点名哪一步不确定。'
    // 用户 2026-11-30：读者是交易员——分析完必须说「这对我的交易有什么影响」。
    /**
     * 这一层是**陈述局势**，不是给读者派活（2026-12-01 用户截图：「去你用的交易所翻一下…回来说一句
     * 哪一批减得更多」）。旧写法是「各该怎么做」「什么读数一出现就该动」——「动作」这个字眼把句子
     * 推成第二人称命令，缺口一来就顺理成章变成「你去查」。
     *
     * 要求没变（仍要写仓位含义、该盯的读数、失效条件、最可能错在哪），变的只是**谁来做**：
     * 写这套判断对各类仓位意味着什么，不写让读者去执行或去取数的句子。
     */
    + '读者是交易员，所以「对我意味着什么」要再落一层**对交易的影响**——这一层写的是局势，不是给读者的命令：'
    + `① ${words.holdings}含义——持多头、持空头、空仓各自面对的是什么（不追／减半／分批／等确认再进描述的是这种处境，不给目标价、不预测点位）；`
    + `② 该盯的读数——什么价位或读数一出现，这套判断就要重新评估（只引用快照里已有的区间上下沿、${words.funding}、${words.holdings}变化），以及什么时候**不动**；`
    + '③ 失效条件——什么价位或读数出现就算这套判断错了，写进结构化 invalidation；'
    + '④ 最可能错在哪一步，点名，不许写「注意风险」这种空话。'
}
