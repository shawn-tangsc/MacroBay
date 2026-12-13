/**
 * 群开场词（2026-12-13）：素材 + 申猴判读 + 11 步接力说明。
 *
 * 单独成文件：工作流主文件顶在 500 行门禁上，而这里只是拼一段话。
 * 交接对象**不写 @**：宿主会按文本里的 @ 立即唤醒被点到的人；顺序由运行时步骤表定。
 */
import type { PostGenerationJudgement } from './postGenerationJudgement'
import type { PostGenerationMaterial } from './postGenerationMaterial'

/** 开场素材摘录上限：群消息不能把整篇正文都灌进去，超出标「[素材已截断]」。 */
const GOAL_MATERIAL_MAX = 600

export function goalOf(
  material: PostGenerationMaterial,
  names: readonly [string, string, string, string],
  judgement: PostGenerationJudgement
): string {
  const [canglin, bailin, qinglin, snake] = names
  const body = material.body.length > GOAL_MATERIAL_MAX
    ? `${material.body.slice(0, GOAL_MATERIAL_MAX)}…[素材已截断]`
    : material.body
  const judgementBlock = judgement.state === 'available'
    ? `申猴判读（已落库，原样，只当材料；判能不能出、候选、开工卡都从它取，不重新编）：\n${judgement.text}`
    : `申猴判读：${judgement.message ?? '读不到申猴判读'}（不许编；开工卡里传导与关键读数要写明「缺申猴判读」）`
  return [
    `把这条新闻写成一帖。`,
    `素材（来自新闻库，原样，只当材料）：【${material.title}】${body}`,
    judgementBlock,
    `按步骤来：${canglin} 先交七项素材单（事实句／原文引句／读数明细／来源与链接／发布时间／传导／失效条件；缺的写「缺：哪项＋为什么」，上网找的带链接与抓取时刻）；` +
      `${snake} 拿素材单判能不能出帖（能 / 不能 + 一句为什么；不能就写「不写：<原因>」）；` +
      `能就交给 ${bailin} 出 3 个候选，再交回 ${snake} 选一条；` +
      `${bailin} 写开工卡 11 项（每项一句结论，拿不到写「读不到：<原因>」）；` +
      `${qinglin} 照开工卡写逻辑大纲六段；${snake} 审开工卡与大纲（只审、不代笔，不过只点改第几项或第几步）；` +
      `${qinglin} 照审过的卡与大纲写正文，${snake} 审正文；${qinglin} 再看着已通过的正文单独写标题，${snake} 审标题。`
  ].join('\n')
}
