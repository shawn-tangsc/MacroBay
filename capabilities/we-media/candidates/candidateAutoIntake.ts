import type { PostCandidateAutoIntakeResult } from '@platform/ai/agent/frameworks/dsh/registerDshIpc'

import { candidateIntakeLabelsOf } from '../i18n/candidateIntakeLabels'
import { readLatestNewsMaterial, type PostGenerationMaterial } from '../workflow/postGenerationMaterial'
import { handleSubmitPostCandidate } from './toolHandlers'

export type CandidateAutoIntakeInput = Readonly<{
  dataDir: string
  /** 用例注入：素材读取（默认从新闻库取最新一条可用素材）。 */
  readLatest?: () => PostGenerationMaterial | undefined
  /** 用例注入：候选提交 handler（默认走 we-media 工具 handler）。 */
  submit?: (input: unknown) => Promise<unknown> | unknown
  /** 当前界面语言（平台注入 getAppLanguage）；提供方/来源标签按它取中英两套。 */
  language?: () => Promise<'zh-CN' | 'en-US'>
}>

/**
 * 殿/首页「生成帖子」按钮改投候选的自动投料端口（平台 `registerDshIpc` 调）：
 * 按旧按钮同样的取数逻辑取最新可用新闻素材 → 构造候选素材（pool=material、sourceKind=news、
 * sourceRef=素材 id）→ 写 pending_gate；提交方按用户按钮记为 user。不直接建单、不跑 11 棒。
 * 无素材/失败如实回 `{ok:false, detail}`，不谎报成功。
 */
export function createCandidateAutoIntake(input: CandidateAutoIntakeInput): () => Promise<PostCandidateAutoIntakeResult> {
  const readLatest = input.readLatest ?? (() => readLatestNewsMaterial(input.dataDir))
  const submit = input.submit ?? ((candidate: unknown) => handleSubmitPostCandidate(candidate))
  return async () => {
    let material: PostGenerationMaterial | undefined
    try {
      material = readLatest()
    } catch {
      material = undefined
    }
    if (material === undefined || (material.body.trim() === '' && material.url === undefined)) {
      return { ok: false, detail: '没有可投的新闻素材', seconds: 0 }
    }
    const body = material.body
    const url = material.url?.trim()
    const contentKind = body.trim() !== '' ? 'text' : 'link'
    const language = input.language === undefined
      ? 'zh-CN'
      : await input.language().catch(() => 'zh-CN' as const)
    const labels = candidateIntakeLabelsOf(language)
    const published = material.publishedAt.trim() === '' ? Number.NaN : Date.parse(material.publishedAt)
    const candidate: Record<string, unknown> = {
      pool: 'material',
      contentKind,
      text: contentKind === 'text' ? body : material.title,
      title: material.title,
      ...(url === undefined || url === '' ? {} : { url }),
      sourceKind: 'news',
      ...(material.itemId.trim() === '' ? {} : { sourceRef: material.itemId.trim() }),
      // 来源取该条新闻标题；标题为空才回落本地化「新闻库 / News library」。
      sourceLabel: material.title.trim() !== '' ? material.title.trim() : labels.sourceLabel,
      ...(Number.isFinite(published) ? { sourcePublishedAt: published } : {}),
      submittedBy: 'user',
      submittedByLabel: labels.providerLabel,
      providerKind: 'user'
    }
    let result: unknown
    try {
      result = await submit(candidate)
    } catch {
      return { ok: false, detail: '候选提交暂时不可用 · 稍后再试', seconds: 0 }
    }
    const record = result !== null && typeof result === 'object' && !Array.isArray(result)
      ? result as Record<string, unknown>
      : undefined
    if (record?.ok === true && typeof record.candidateId === 'string' && record.candidateId.trim() !== '') {
      return { ok: true, detail: '已提交 · 待巳蛇初读', seconds: 0, candidateId: record.candidateId }
    }
    if (record?.reason === 'candidates-not-wired' || record?.reason === 'not-wired') {
      return { ok: false, detail: '候选提交暂时不可用 · 稍后再试', seconds: 0 }
    }
    return { ok: false, detail: '这次没提交成功 · 稍后再试', seconds: 0 }
  }
}
