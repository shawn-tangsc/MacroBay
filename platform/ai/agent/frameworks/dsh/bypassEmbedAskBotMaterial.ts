import type { ChannelTurnMaterial } from '@platform/ai/agent-platform/channels/currentChannelTurn.ts'
import { beginPostDispatch } from './bypassEmbedPostDispatchDedupe.ts'
import { postMaterialReuseNote, recallPostMaterial, rememberPostMaterial } from './bypassEmbedPostMaterialCache.ts'
import { safeTruncate } from './bypassEmbedSafeTruncate.ts'

/**
 * ask_bot 的成稿素材块（用户 2026-12-11，架构师方案）：
 * **素材由平台拼，模型只写「要答的问题」**——不让模型逐字抄长文（06:18 那单就是这么抄丢的）。
 *
 * 口径：
 *  - 只在 `workflow=post` 使用；素材来自本轮入站上下文（`currentChannelTurnMaterial`）；
 *  - 原样文本，不概括；超 goal 上限时只留来源/标题 + 前 N 字，并**显式**标 `[素材已截断]`；
 *  - 拼完的总长不得超过 `limit`（提问段必须留下，否则等于没问要答什么）；
 *  - 不做内容判断：这里只拼，不检查「模型有没有写素材」（缺素材在派之前就拒）。
 */
export const ASK_BOT_MATERIAL_BLOCK_HEADER = '【素材 · 原样，只当材料】'
export const ASK_BOT_MATERIAL_TRUNCATED = '[素材已截断]'
export const ASK_BOT_QUESTION_BLOCK_HEADER = '【要答的问题 · 读者视角】'
/**
 * 默认问题与默认读者（2026-12-11 真机：祖师爷只写「给我一个帖子」，巳蛇三样都缺、第一问就拒）。
 *
 * **固定拼、不判断**：平台不扫模型写的 goal 来判断「它写没写问题」——那是内容判断。
 * 所以这两句恒在：模型写了就以它的原文为准（原样保留在上面），没写也有一句可答的；
 * 读者同理，用素材主体兜住。
 */
export const ASK_BOT_DEFAULT_QUESTION = '这条对关心它的人意味着什么？'
export const ASK_BOT_READER_BLOCK_HEADER = '【读者 · 默认】'
export const ASK_BOT_DEFAULT_READER = '关心这条新闻的人（以素材里的主体为准）'

export function buildAskBotPostGoal(
  question: string,
  material: ChannelTurnMaterial,
  limit: number,
  /** 沿用上一轮素材时的那一行（明确告诉目标不是本轮引用的）；本轮真引用时不给。 */
  reusedNote?: string
): string {
  const source = [material.sourceAgentName, material.sentAt].filter((value): value is string => value !== undefined && value !== '').join(' · ')
  const title = material.title === undefined || material.title.trim() === '' ? '' : material.title.trim()
  const header = [
    ASK_BOT_MATERIAL_BLOCK_HEADER,
    ...(source === '' ? [] : [`来源：${source}`]),
    ...(title === '' ? [] : [`标题：${title}`]),
    ...(reusedNote === undefined || reusedNote === '' ? [] : [reusedNote])
  ].join('\n')
  const asked = question.trim()
  // 顺序：读者 → 默认问题 → 模型写的问题（放最后，读起来就是「它在问什么」）。
  const questionBlock = [
    ASK_BOT_READER_BLOCK_HEADER,
    ASK_BOT_DEFAULT_READER,
    ASK_BOT_QUESTION_BLOCK_HEADER,
    `（平台默认，恒在）${ASK_BOT_DEFAULT_QUESTION}`,
    ...(asked === '' ? [] : [asked])
  ].join('\n')
  const fixed = `${header}\n正文：\n${questionBlock}\n`
  const bodyBudget = Math.max(0, limit - fixed.length - ASK_BOT_MATERIAL_TRUNCATED.length - 1)
  const text = material.text.trim()
  // 切在安全处（不切半个转义、不切代理对）：宿主侧对超长单条消息的裁剪切在序列化之后，
  // 我们在自己这一跳就别再制造一个「半截转义」的坏包（2026-12-12 真机 400）。
  const cut = safeTruncate(text, bodyBudget)
  const body = cut.truncated ? `${cut.text}\n${ASK_BOT_MATERIAL_TRUNCATED}` : text
  return `${header}\n正文：\n${body}\n${questionBlock}`
}

/**
 * 成稿类（`workflow=post`）的「派之前」准备（2026-12-11）：取本轮素材 → 拼 goal → 记一行诊断。
 *
 * **这里只拼与记，不判内容**：素材缺失是「派之前」的事实判断（没有就把话交回读者），
 * 不是「模型写得合不合格」——红线在后者。
 */
export function prepareAskBotPostGoal(input: Readonly<{
  baseGoal: string
  limit: number
  material: ChannelTurnMaterial | null
  requestKey?: string
  target: string
  /** 沿用上一轮素材时的说明行（本轮真引用时不给）。 */
  reusedNote?: string
  log?: (event: string, fields: Record<string, unknown>) => void
}>): Readonly<{ ok: true; goal: string; materialTitle?: string } | { ok: false; reason: 'material-missing' }> {
  const material = input.material
  if (material === null || material.text.trim() === '') {
    input.log?.('ask-bot-post-goal', { requestKey: input.requestKey, target: input.target, material: 'missing' })
    return { ok: false, reason: 'material-missing' }
  }
  const goal = buildAskBotPostGoal(input.baseGoal, material, input.limit, input.reusedNote)
  // 诊断一行：素材拼上没有、问题写没写、拼完多长、有没有截断——都不作判断。
  input.log?.('ask-bot-post-goal', {
    requestKey: input.requestKey,
    target: input.target,
    material: 'present',
    materialChars: material.text.length,
    questionChars: input.baseGoal.trim().length,
    goalChars: goal.length,
    truncated: goal.includes(ASK_BOT_MATERIAL_TRUNCATED)
  })
  // 标题一起交下去：**派活这一刻是唯一能把它带走的时机**（记录侧不会再有第二次机会）。
  const title = material.title?.trim()
  return { ok: true, goal, ...(title === undefined || title === '' ? {} : { materialTitle: title }) }
}

/** 成稿类的一步到位：不是 post 就回 null；是 post 就返回拼好的 goal 或「素材缺失」的失败体。 */
export function askBotPostGoalOrFailure(input: Readonly<{
  workflow: string | undefined
  baseGoal: string
  limit: number
  /** **只在 post 时才会被调用**：非成稿类不该去读素材（那会让无关的派活也碰频道回合状态）。 */
  readMaterial: () => ChannelTurnMaterial | null
  requestKey?: string | undefined
  target: string
  log?: ((event: string, fields: Record<string, unknown>) => void) | undefined
  /** 同一会话里紧接重试时沿用上一轮素材；换会话/超 10 分钟都不沿用（`POST_MATERIAL_CACHE_TTL_MS`）。 */
  conversationKey?: string | undefined
  now: number
  failureText: (code: 'material-missing' | 'post-duplicate') => string
}>): Readonly<{ ok: true; goal: string; release: () => void; materialTitle?: string } | { ok: false; failure: { code: 'material-missing' | 'post-duplicate'; text: string } }> | null {
  if (input.workflow !== 'post') return null
  const fresh = input.readMaterial()
  let material: ChannelTurnMaterial | null = fresh
  let reusedNote: string | undefined
  const conversationKey = input.conversationKey ?? ''
  if (fresh !== null && fresh.text.trim() !== '') {
    // 本轮真引用了：用它，并刷新这个会话的「最近一次素材」。
    rememberPostMaterial({ conversationKey, material: fresh, now: input.now })
  } else if (conversationKey !== '') {
    const hit = recallPostMaterial({ conversationKey, now: input.now })
    if (hit !== undefined) {
      material = hit.material
      reusedNote = postMaterialReuseNote(hit.cachedAt)
      input.log?.('ask-bot-post-material-reused', { requestKey: input.requestKey, target: input.target, cachedAt: hit.cachedAt })
    }
  }
  const prepared = prepareAskBotPostGoal({
    baseGoal: input.baseGoal, limit: input.limit, material, target: input.target,
    ...(input.requestKey === undefined ? {} : { requestKey: input.requestKey }),
    ...(reusedNote === undefined ? {} : { reusedNote }),
    ...(input.log === undefined ? {} : { log: input.log })
  })
  if (!prepared.ok || material === null) {
    return { ok: false, failure: { code: 'material-missing', text: input.failureText('material-missing') } }
  }
  // 去重：同素材 + 同要求，在飞或窗口内已受理过 → 不派，回固定话术（只比相同/不同，不看内容质量）。
  const gate = beginPostDispatch({
    text: material.text, ...(material.title === undefined ? {} : { title: material.title }),
    question: input.baseGoal, now: input.now,
    ...(input.requestKey === undefined ? {} : { requestKey: input.requestKey })
  })
  if (!gate.ok) {
    input.log?.('ask-bot-dedupe-hit', { keyHash: gate.keyHash, targetBotId: input.target, reason: gate.reason })
    return { ok: false, failure: { code: 'post-duplicate', text: input.failureText('post-duplicate') } }
  }
  return {
    ok: true, goal: prepared.goal, release: gate.release,
    ...(prepared.materialTitle === undefined ? {} : { materialTitle: prepared.materialTitle })
  }
}
