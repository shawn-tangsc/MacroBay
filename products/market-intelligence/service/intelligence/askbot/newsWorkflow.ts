import type { AskBotWorkflow, AskBotWorkflowContext } from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBot'

/**
 * 一条新闻的「四跳」工作流（Chief 2026-12-11 定）。
 *
 * 为什么要分跳：申猴这个 bot 的会话是长期复用的，正文一进去就再也出不来，
 * 单次上下文会随条数一路涨（实测同一条会话连跑三次：92K → 152K → 210K token）。
 * 拆成三只 bot 之后，**原文只进「取数」那一只**，**提炼只在「提炼」那一只**，
 * 申猴只看草稿——它的上下文里永远没有原文。
 *
 * 顺序固定，任一跳失败就整单中断、由平台把原因交回发起人；**不写半份稿**。
 * 这里只管「按顺序问、把回答拼起来」；落库与推送在装配层。
 */

/** 取数那只（申猴 · 取数）。名字来自角色表，不在别处第二份。 */
export const NEWS_FETCH_BOT = '青尾'
/** 提炼那只（申猴 · 提炼）。 */
export const NEWS_DIGEST_BOT = '墨尾'

/** 取数题面：固定标签行，代码按 `^标签：` 切段——不要求模型输出 JSON。 */
export const NEWS_FETCH_QUESTION = [
  '读取下面这条新闻的原文，并按固定标签逐行回答；缺哪一项就写「无」，不要省略标签本身。',
  '',
  '原文来源：<article / search-result / list-summary / none>',
  '正文摘录：<正文前 600 字；没有就写「无」>',
  '引句：',
  '- <逐字照抄的引句>',
  '可用读数：',
  '- <指标名>=<值>（<时刻>）',
  '拿不到的原因：<具名原因；拿到就写并写 none>'
].join('\n')

/** 提炼题面：读原文包出草稿，仍然是固定标签。 */
export const NEWS_DIGEST_QUESTION = [
  '下面是这条新闻的原文包。请只在原文包范围内提炼，按下固定标签逐行回答；缺哪一项写「无」。',
  '',
  '事实：<≤120 字，只陈述谁做了什么>',
  '引句：<从原文包照抄一句>',
  '方向：<偏多 / 偏空 / 中性>',
  '强度：<1-5 的整数>',
  '重要性：<1-5 的整数（新闻本身的重量）>',
  '市场影响：<是 / 否>',
  '谁最关心：<现实存在的群体名，6-10 字；说不出写「无」>',
  '结论：<方向词开头 + 最关键的事实，≤40 字>',
  '值得深读：<是 / 否> — <≤30 字理由>'
].join('\n')

/**
 * 审核题面（发给申猴本人）。
 *
 * **只给草稿**：草稿里只有标签段，原文与引句原文都不进来——这正是省上下文的所在。
 */
export const NEWS_REVIEW_QUESTION = [
  '下面是一条新闻的草稿（由小弟提炼，你没看过原文）。请基于草稿给出三段，按下固定标签逐行回答。',
  '',
  '影响：<影响哪个市场 / 通过什么传导 / 多快见效>',
  '印证：<哪些读数支持这个判断；没有就写「无」>',
  '失效：<出现什么事件或数据，这个判断就不成立>'
].join('\n')

/** 一次工作的结果：成功给三段产出，失败给具名码（装配层据此写 `monkey_news_work`）。 */
export type NewsWorkflowRecord =
  | Readonly<{ status: 'published'; fetchText: string; digestText: string; reviewText: string }>
  | Readonly<{ status: 'failed'; failureCode: string }>

export type NewsWorkflowDeps = Readonly<{
  /** 留痕：跳次与输入长度；不注入就只返回结果。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
  /**
   * 落库钩子：一次工作一行。装配层写 `monkey_news_work`；不注入就只返回文本（测试与旧装配）。
   * 失败时只给具名码、不给半份正文——「不写半份稿」在这里是**形状**，不是判断。
   */
  record?: (input: Readonly<{ requestKey: string; goal: string; result: NewsWorkflowRecord }>) => void
}>

/** 从一段「标签：值」文本里取若干标签的值；取不到给空串（缺席，不抛错）。 */
export function parseLabelled(text: string, labels: readonly string[]): Record<string, string> {
  const lines = text.split(/\r?\n/u)
  const found: Record<string, string> = {}
  let current: string | undefined
  for (const raw of lines) {
    const line = raw.trim()
    if (line === '') continue
    const match = /^([^：:]{1,12})[：:]\s*(.*)$/u.exec(line)
    if (match !== null) {
      const key = match[1]?.trim() ?? ''
      // 只收本次要的标签；遇到别的标签就当这一段落结束，绝不再往上一个标签里续行
      // （否则「正文摘录」会被粘进「原文来源」）。
      current = labels.includes(key) ? key : undefined
      if (current !== undefined) found[current] = (match[2] ?? '').trim()
      continue
    }
    // 续行（如引句的 `- ` 行）归到当前标签下。
    if (current !== undefined) found[current] = `${found[current] ?? ''}\n${line}`.trim()
  }
  return found
}

/** 把发起方的交办文本抬成「取数任务」：原文交给取数那只，不让申猴看到。 */
export function fetchGoalOf(goal: string): string {
  return `${NEWS_FETCH_QUESTION}\n\n=== 这条新闻 ===\n${goal.trim()}`
}

/** 提炼任务：只把取数那只交回来的原文包转给提炼那只。 */
export function digestGoalOf(原文包: string): string {
  return `${NEWS_DIGEST_QUESTION}\n\n=== 原文包 ===\n${原文包.trim()}`
}

/** 审核任务：只把提炼那只交回来的草稿转给申猴；**原文一个字都不进**。 */
export function reviewGoalOf(草稿: string): string {
  return `${NEWS_REVIEW_QUESTION}\n\n=== 草稿 ===\n${草稿.trim()}`
}

/**
 * 四跳工作流本体。
 *
 * 返回值是给发起方看的一句话（申猴那三段），投递与落库由装配层做。
 */
export function createNewsWorkflow(deps: NewsWorkflowDeps = {}): AskBotWorkflow {
  const log = deps.log ?? ((): void => {})

  const record = deps.record
  return async function run(context: AskBotWorkflowContext): Promise<string | void> {
    const fail = async (code: string, detail?: string): Promise<void> => {
      log('ask-bot-news-workflow-failed', { code, ...(detail === undefined ? {} : { detail }) })
      if (record !== undefined) record({ requestKey: context.requestKey, goal: context.goal, result: { status: 'failed', failureCode: code } })
      await context.reportFailure(detail === undefined ? { code } : { code, detail })
    }

    // 第一跳：取数。原文只在这一跳里流转。
    const fetched = await context.askOther({ botName: NEWS_FETCH_BOT, goal: fetchGoalOf(context.goal) })
    if (!fetched.ok) return fail('news-fetch-failed', fetched.code)
    const 原文包 = fetched.text.trim()
    if (原文包 === '') return fail('news-fetch-empty')
    const 来源 = parseLabelled(原文包, ['原文来源', '拿不到的原因'])
    log('ask-bot-news-workflow-hop', {
      hop: 'fetch',
      bot: NEWS_FETCH_BOT,
      bytes: 原文包.length,
      source: 来源['原文来源'] ?? '',
      unavailable: 来源['拿不到的原因'] ?? ''
    })

    // 第二跳：提炼。只看原文包，不给外网。
    const digested = await context.askOther({ botName: NEWS_DIGEST_BOT, goal: digestGoalOf(原文包) })
    if (!digested.ok) return fail('news-digest-failed', digested.code)
    const 草稿 = digested.text.trim()
    if (草稿 === '') return fail('news-digest-empty')
    log('ask-bot-news-workflow-hop', { hop: 'digest', bot: NEWS_DIGEST_BOT, bytes: 草稿.length })

    // 第三跳：审核。**只给草稿**——原文与引句原文都不进申猴的上下文。
    const reviewed = await context.askWithStatus(reviewGoalOf(草稿))
    if (reviewed.status !== 'ok')
      return fail(reviewed.status === 'empty' ? 'news-review-empty' : `news-review-${reviewed.status}`)
    const 定稿 = reviewed.text.trim()
    if (定稿 === '') return fail('news-review-empty')
    log('ask-bot-news-workflow-hop', { hop: 'review', bot: context.botName, bytes: 定稿.length })

    // 交给发起方：草稿的事实 + 申猴的三段。身份行与推送由装配层拼。
    if (record !== undefined) {
      record({
        requestKey: context.requestKey, goal: context.goal,
        result: { status: 'published', fetchText: 原文包, digestText: 草稿, reviewText: 定稿 }
      })
    }
    return [草稿, 定稿].join('\n\n')
  }
}
