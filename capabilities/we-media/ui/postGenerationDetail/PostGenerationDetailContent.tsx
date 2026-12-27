import { Fragment, type ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import type { WorkLogDetail } from '@platform/agent-hall'
import type { PostGenerationBrief } from '../../contracts/postGenerationBrief'
import { planFormOf } from '../../workflow/postGenerationTraceFields'
import { POST_STEP_LABELS } from '../../workflow/postWorkflowTimeouts'
import { POST_RUN_TEXT, RECEIPT_ITEMS } from '../postRunDetail/postRunDetailText'
import {
  BriefGroup,
  ExpandedGroup,
  GroupAbsent,
  GroupEmpty,
  Line,
  Missing,
  PREP_LABEL_KEYS,
  PREP_NAMES,
  actorDisplayOf,
  briefHasContentOf,
  reviewLineTextOf,
  stepCellTextOf,
  textOf,
  type MissingMode,
  type Resolve
} from './postGenerationDetailParts'
import { phonePushDisplayOf, postGenerationStatusSegmentsOf } from './postGenerationStatus'
import { latestWorkLogItemOf } from '../../contracts/postRunOutcome'
import '../postRunDetail/postRunDetail.css'

/**
 * 「巳蛇 · 生成帖子」详情页（2026-12-14 界面设计定稿规格，十一棒）。
 *
 * **只读结构化字段**（契约 schema: 2），不按步骤序号去抓原文：
 * `plan`／`materialSheet`／`prep`／`outline`／`reviews`／`post`。序号一错整页就错的
 * 那个坑（开工卡那格塞进正文、大纲变成正文六段）就是按 index 取内容造成的，这里不再做。
 * 只有两处还读 `steps`：② 过程时间线本身，和 ⓪ 棒的**初判原文**（契约里没有这个字段，
 * 它只有一句原文可读，不是结构化内容）。
 *
 * 三种缺态分开（规格 §3／Chief 2026-12-14）：老行没有 `schema` → 琥珀「字段未落」；
 * 新行键是 `null` → 中性「这单没记」；读不到 → 块级错误态（本页现在只有申猴判读有这条）。
 *
 * 八块＝阅读顺序：① 正文 → 状态条 → ② 过程 → ③ 判断 → ④ 素材 → ⑤ 开工前 → ⑥ 大纲
 * → ⑦ 审稿 → ⑧ 回执 → ⑨ 发布 → 附 失败四件（仅失败单）。组框始终在，这一轮没记录就一行「暂无记录」。
 */
export type PostGenerationReview = Readonly<{ verdict?: string; reason?: string; rounds?: string }>

export type PostGenerationPayload = Readonly<{
  /** 2＝结构化字段已落；老行没有这个键（三种缺态的第一档）。 */
  schema?: number
  kind?: string
  brief?: PostGenerationBrief | null
  plan?: Readonly<{ form?: string; writer?: string; defaulted?: boolean }> | null
  materialSheet?: Readonly<Record<string, string | null>> | null
  news?: Readonly<{ itemId?: string; title?: string; url?: string; publishedAt?: string }>
  steps?: readonly Readonly<{
    at?: string
    actor?: string
    name?: string
    data?: string
    ms?: number
    index?: number
    /** 这一棒交过几次（可覆盖、必留历史）：最后一次是当前版，前面都留着。 */
    submissions?: readonly Readonly<{ who?: string; at?: string; content?: string; round?: number | null }>[]
  }>[]
  ok?: boolean
  detail?: string
  seconds?: number
  /** 契约（2026-12-14，`bfdfa5647`）：`{state, channel, at}`，渠道是稳定 key（现在只有 `phone`），reason 另存。 */
  delivery?: Readonly<{ state?: string; channel?: string; reason?: string; at?: string | null }>
  /** §9.40 成稿推手机结局（优先于 delivery；旧记录没有这个键）。 */
  readyPush?: Readonly<{ state?: string; channel?: string; at?: string | null; reason?: string }> | null
  prep?: Readonly<Record<string, string | null>> | null
  outline?: Readonly<Record<string, string | null>> | null
  reviews?: Readonly<{ card?: PostGenerationReview; draft?: PostGenerationReview; title?: PostGenerationReview; final?: PostGenerationReview }> | null
  /** 成品快照（架构师 §4.3）：`body` 只认结构化正文、`title` 终审（旧审标题）优先，`source` 说明来路。 */
  post?: Readonly<{ title?: string; body?: string; source?: string }> | null
  /** 回执六项（§4.2）：整块 null＝没有正文步；六键全 null＝有正文步没交回执。 */
  receipt?: Readonly<Record<string, string | null>> | null
  members?: readonly string[]
  handover?: string
  judgement?: Readonly<{ state?: string; text?: string; message?: string; fallback?: boolean }>
  fail?: Readonly<{ code?: string; group?: string; step?: string; last?: string }>
}>

/**
 * 回执六项：顺序与两套名字都在 `postRunDetailText.RECEIPT_ITEMS` 一张表里（2026-12-14 架构师 §4.2）。
 * 这里不再自己列一遍中文项名——i18n 键名已改成 ASCII（读屏/aria 键要能用），两处各写一份就会漂。
 */

/** 审稿行：新单 8 棒只有一行终审；旧记录保留旧三行读取兼容。 */
const REVIEW_ROWS_FINAL = Object.freeze([
  { key: 'final', labelKey: POST_RUN_TEXT.reviewStage.final }
] as const)
const REVIEW_ROWS_LEGACY = Object.freeze([
  { key: 'card', labelKey: POST_RUN_TEXT.reviewStage.card },
  { key: 'draft', labelKey: POST_RUN_TEXT.reviewStage.draft },
  { key: 'title', labelKey: POST_RUN_TEXT.reviewStage.title }
] as const)

/** 大纲六段：契约的六个键，顺序固定（规格 §2 ⑥）。 */
const OUTLINE_ROWS = Object.freeze([
  { key: '判断', labelKey: POST_RUN_TEXT.outline.judgment },
  { key: '数据', labelKey: POST_RUN_TEXT.outline.data },
  { key: '换算', labelKey: POST_RUN_TEXT.outline.conversion },
  { key: '行动', labelKey: POST_RUN_TEXT.outline.action },
  { key: '成本与门槛', labelKey: POST_RUN_TEXT.outline.cost },
  { key: '情绪落点', labelKey: POST_RUN_TEXT.outline.sentiment }
] as const)

/** 素材单七项（契约键全在，缺的 null）：来源与链接／发布时间已在顶上单独一行，这里不重复。 */
const MATERIAL_ROWS = Object.freeze([
  { key: '事实句', labelKey: POST_RUN_TEXT.material.fact },
  { key: '原文引句', labelKey: POST_RUN_TEXT.material.quotes },
  { key: '读数明细', labelKey: POST_RUN_TEXT.material.readings },
  { key: '传导', labelKey: POST_RUN_TEXT.material.conduction },
  { key: '失效条件', labelKey: POST_RUN_TEXT.material.invalidation }
] as const)

export function PostGenerationDetailContent({ detail, resolveText: resolveTextProp }: Readonly<{
  detail: WorkLogDetail
  resolveText: Resolve
}>): ReactElement | null {
  /**
   * 参数**在这里填**（2026-12-14 真机：屏上直接出现 `{count} 字`、`{n} 次`、`{count} 秒`）。
   * 原因：注入进来的解析器只认键、不吃第二个参数，模板占位符原样返回。
   * 这一层兜住它——解析器已经填过的（测试里的那种）没有占位符，这里是空操作。
   */
  const resolveText: Resolve = (key, params) => {
    const raw = resolveTextProp(key, params)
    if (params === undefined) return raw
    return raw.replace(/\{(\w+)\}/gu, (whole, name: string) => (params[name] === undefined ? whole : String(params[name])))
  }
  // 与抽屉头、殿列表读同一版（用户 2026-12-14：头读 12 版 running、内容读 14 版 failed）。
  const latest = latestWorkLogItemOf(detail.items)
  if (latest === undefined) return null
  const payload = (latest.payload ?? {}) as PostGenerationPayload
  const status = latest.status
  const timeZone = useShellTimeZone()
  const timeOf = (iso: string): string => (iso === '' ? '' : formatShellClock(iso, { timeZone }) ?? iso)
  const msText = (ms: unknown): string => (typeof ms === 'number' && Number.isFinite(ms) ? resolveText(POST_RUN_TEXT.unit.seconds, { count: String(Math.round(ms / 100) / 10) }) : '')
  const secondsText = (seconds: unknown): string => (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? resolveText(POST_RUN_TEXT.unit.seconds, { count: String(Math.round(seconds)) }) : '')
  /** 缺态档位：有 schema>=2 就是「这单没记」，老行是「字段未落」。 */
  const isThreeStep = typeof payload.schema === 'number' && payload.schema >= 5
  const missing: MissingMode = typeof payload.schema === 'number' && payload.schema >= 2 ? 'run' : 'field'
  const steps = payload.steps ?? []
  const news = payload.news ?? {}
  const plan = payload.plan ?? null
  const sheet = payload.materialSheet ?? null
  const prep = payload.prep ?? null
  const outline = payload.outline ?? null
  const reviews = payload.reviews ?? null
  const reviewRows = isThreeStep || (typeof payload.schema === 'number' && payload.schema >= 4) || reviews?.final !== undefined
    ? REVIEW_ROWS_FINAL
    : REVIEW_ROWS_LEGACY
  const judgement = payload.judgement
  const delivery = payload.delivery
  const failed = status === 'failed'
  const statusLine = postGenerationStatusSegmentsOf(payload, status, resolveText, timeOf)
  const members = payload.members ?? []
  const groupName = textOf((latest.detailRef as Record<string, unknown>).groupName as string)
  /**
   * 契约的 `post` 是唯一来源（架构师 §4.3），不回退去切正文、也不从 `steps` 里解析。
   * 缺态按契约分两档：老行没有这个键＝字段未落；新行有键但 `body` 空＝这单没交正文（中性）。
   */
  const post = { title: textOf(payload.post?.title), body: textOf(payload.post?.body) }
  const postMissing: MissingMode = payload.post === undefined || payload.post === null ? 'field' : 'run'
  /**
   * 回执（§4.2）：整块 `null` ＝ 没有正文步（组内一行「暂无记录」）；六键全 null ＝ 有正文步没交
   * （逐行「未记录」）；老行没有 `receipt` 键 ＝ 字段未落。值原文、可多行，不切不截。
   */
  const receipt = payload.receipt
  const receiptMissing: MissingMode = receipt === undefined ? 'field' : 'run'
  const receiptValues = RECEIPT_ITEMS.map((row) => ({ item: row.item, labelKey: row.labelKey, value: textOf(receipt?.[row.item]) }))
  const receiptBlank = receiptValues.every((entry) => entry.value === '')
  /**
   * ⓪ 棒原文（初判）：契约没有这个字段，只有这一处还读 steps，且**只认 index === 0**。
   * 老行没有 index 时不再拿 `steps[0]` 凑——那正是「认步偏一格」的残留（界面设计 2026-12-14）。
   */
  const initialText = textOf(steps.find((step) => step.index === 0)?.data)
  /** 体裁：一处取（`planFormOf` 管新行 form、老行 style 映射、没有 plan 三种情况），界面不写第二张表。 */
  const form = planFormOf(payload as unknown as Record<string, unknown>)
  // 体裁只有一种：写侧只写 form；老行的 style 由 planFormOf 映射；plan 整个没有时也按默认显示这一种。
  const formText = form === undefined || form === null || form === 'opinion-comment'
    ? resolveText(POST_RUN_TEXT.judgement.form.opinionComment)
    : ''
  const formDefaulted = form === undefined || form === null || plan?.defaulted === true
  const anyJudgement = initialText !== '' || formText !== '' || textOf(plan?.writer) !== '' || textOf(judgement?.text) !== '' || judgement?.state === 'unavailable'
  /** 契约的写法是「键全在、缺为 null」——判有内容只能看「有没有一个键真的非空」，不能看对象是不是 null。 */
  const materialSheetAny = MATERIAL_ROWS.some((row) => textOf(sheet?.[row.key]) !== '')
    || textOf(sheet?.['来源与链接']) !== '' || textOf(sheet?.['发布时间']) !== ''
  const anyMaterial = materialSheetAny || textOf(news.title) !== '' || textOf(news.url) !== '' || textOf(news.publishedAt) !== ''
  const anyOutline = OUTLINE_ROWS.some((row) => textOf(outline?.[row.key]) !== '')
  const anyBrief = briefHasContentOf(payload.brief)
  const anyReview = reviewRows.some((row) => {
    const entry = reviews?.[row.key]
    return textOf(entry?.verdict) !== '' || textOf(entry?.reason) !== '' || textOf(entry?.rounds) !== ''
  })
  const prepValues = PREP_NAMES.map((name) => ({ name, value: textOf(prep?.[name]) }))

  /**
   * 「数据未上报」是**整单级**那句话（界面设计 2026-12-14）：只有连正文、时间线、六组全空才画，
   * 不许拿它顶替某一块的缺态（那会把「这一块没记」说成「这一单没数据」）。
   */
  // 判「这一单有没有写过东西」只看**库里有值的**，不看界面的默认值（体裁恒显示「观点评论（按默认）」）。
  const recordedJudgement = initialText !== '' || plan !== null || textOf(judgement?.text) !== '' || judgement?.state === 'unavailable'
  const nothingAnywhere = post.title === '' && post.body === '' && steps.length === 0
    && !recordedJudgement && !anyMaterial && !anyOutline && !anyReview && !anyBrief
    && !prepValues.some((entry) => entry.value !== '')
    && (!Array.isArray(receipt) && (receipt === null || receipt === undefined || receiptBlank))
  return (
    /**
     * 根容器必须是 `.post-run`：字号三个变量定义在它上面（`postRunDetail.css:12-15`）。
     * 少了它整页吃抽屉默认大字号——用户 2026-12-13 三次指出的「字体太大」就是这个。
     */
    <div className="post-run">
      {/* ① 正文块：最终稿件（标题 + 正文）。整单全空才一句「数据未上报」；否则缺哪格画哪格的缺态。 */}
      {nothingAnywhere
        ? <p className="post-run__not-reported">{resolveText(POST_RUN_TEXT.notReported)}</p>
        : (
          <section className="post-run__post">
            <div className="post-run__title-row">
              {/* 标题是独立字段：有值就画一行（大一号）；这一单没写就画缺态，不留一个空 h2。 */}
              {post.title === ''
                ? <Missing mode={postMissing} resolveText={resolveText} />
                : <h2 className="post-run__post-title">{post.title}</h2>}
            </div>
            {/*
              正文同样要画缺态（界面设计 2026-12-14）：标题在、正文空时原来是一格空白，
              读者分不清「这单没交正文」和「界面坏了」，也正好在假绿里被几组别的「未记录」盖过去。
              正文不封顶（用户 2026-12-13「不要有滚动条」）：抽屉自己那条滚动就够了。
            */}
            {post.body === ''
              ? <div className="post-run__post-body"><Missing mode={postMissing} resolveText={resolveText} /></div>
              : <div className="post-run__post-body" style={{ maxHeight: 'none', overflow: 'visible' }}>{post.body}</div>}
          </section>
        )}

      {/* 状态条：三段 span（首词 · 发出时刻 · 手机），失败走 danger。 */}
      <p className="post-run__status" data-tone={statusLine.tone}>
        {statusLine.segments.map((segment, index) => (
          <Fragment key={`${String(index)}-${segment}`}>
            {index === 0 ? null : <span className="post-run__dot" aria-hidden="true">·</span>}
            <span>{segment}</span>
          </Fragment>
        ))}
      </p>

      {/* ② 过程：组头下先三行群信息（群名／成员／交接），再逐棒的交付原文（时间线本身就是步骤）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.narrative.process} metaText={String(steps.length)} resolveText={resolveText}>
        {steps.length === 0 ? (
          groupName === '' && members.length === 0 && textOf(payload.handover) === ''
            ? <GroupEmpty resolveText={resolveText} />
            : <div className="post-run__rows">
              <Line labelKey={POST_RUN_TEXT.collab.group} resolveText={resolveText} value={groupName} />
              <Line labelKey={POST_RUN_TEXT.collab.members} resolveText={resolveText} value={members.join('、')} />
              <Line labelKey={POST_RUN_TEXT.collab.handover} resolveText={resolveText} value={textOf(payload.handover)} />
            </div>
        ) : (
          <>
            <div className="post-run__rows">
              <Line labelKey={POST_RUN_TEXT.collab.group} resolveText={resolveText} value={groupName} />
              <Line labelKey={POST_RUN_TEXT.collab.members} resolveText={resolveText} value={members.join('、')} />
              <Line labelKey={POST_RUN_TEXT.collab.handover} resolveText={resolveText} value={textOf(payload.handover)} />
            </div>
            <div className="post-run__tl">
              {steps.map((step, position) => {
                /**
                 * 交过几次只看 `submissions.length`（运行时一步一槽、重交只覆盖同一槽，
                 * 「同一个 index 出现几行」那个后缀是死代码——界面设计 2026-12-14）。
                 * 计数进步骤名格、只在 >1 时出现，不新增列、不动五列布局。
                 */
                const count = step.submissions?.length ?? 0
                /**
                 * 每行只留四样（用户 2026-12-14）：「时间 / 谁 / 内容第一行截断 / 耗时」。
                 * 原文整段不再铺（那一屏满屏原文就是这条反馈），第一行兼作这一步的标识；
                 * `×N` 只在改过稿时出现，仍在五列网格里（不动共享 CSS，它是 sha256 守卫的）。
                 */
                return (
                  <div className="post-run__tl-row" key={`${textOf(step.at)}-${String(position)}`}>
                    <span className="post-run__tl-t">{textOf(step.at) === '' ? '' : timeOf(textOf(step.at))}</span>
                    <span className="post-run__tl-who">{actorDisplayOf(textOf(step.actor), members, resolveText)}</span>
                    <span className="post-run__tl-what">{stepCellTextOf(textOf(step.name), textOf(step.data))}</span>
                    {/* 光秃秃的「×5」读者看不懂（用户 2026-12-14）：写成「交过 5 次」，仍只在 >1 时出现。 */}
                    <span className="post-run__tl-res">{count > 1 ? resolveText(POST_RUN_TEXT.stepTimes, { count: String(count) }) : ''}</span>
                    <span className="post-run__tl-ms">{msText(step.ms)}</span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </ExpandedGroup>

      {/* §9.60 三棒（schema 5）：初判 brief 四组五行；旧 8 棒不渲染这一组。 */}
      {isThreeStep ? <BriefGroup brief={payload.brief} missing={missing} resolveText={resolveText} /> : null}

      {isThreeStep ? null : (
      <>
      {/* ③ 判断：⓪ 棒初判原文 ＋ 契约的 plan（版面／写手）＋ 申猴判读（读不到是块级错误＋原因）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.judgement} resolveText={resolveText}>
        {anyJudgement ? (
          <div className="post-run__rows">
            <Line labelKey={POST_RUN_TEXT.judgement.initial} resolveText={resolveText} value={initialText} missing={missing} />
            {/* 体裁只有一个（观点评论）：plan 缺失或解析成 null 时也画它并标「（按默认）」，不画「未记录」。 */}
            <Line labelKey={POST_RUN_TEXT.judgement.style} resolveText={resolveText} value={formText} missing={missing}>
              {formText === '' ? undefined : (
                <>
                  {formText}
                  {formDefaulted ? <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.judgement.styleDefaulted)}</span> : null}
                </>
              )}
            </Line>
            <Line labelKey={POST_RUN_TEXT.judgement.writer} resolveText={resolveText} value={plan === null ? '' : actorDisplayOf(textOf(plan.writer), members, resolveText)} missing={missing} />
            {formDefaulted ? helpTrigger({ text: resolveText(POST_RUN_TEXT.judgement.styleDefaultedNote) }) : null}
            {judgement?.state === 'unavailable' ? (
              <Line labelKey={POST_RUN_TEXT.judgement.reader} resolveText={resolveText}>
                <>
                  {resolveText(POST_RUN_TEXT.judgement.unavailable)}
                  {textOf(judgement.message) === '' ? null : <span className="post-run__tl-ms">{textOf(judgement.message)}</span>}
                </>
              </Line>
            ) : (
              <Line labelKey={POST_RUN_TEXT.judgement.reader} resolveText={resolveText} value={textOf(judgement?.text)} missing={missing}>
                {textOf(judgement?.text) === '' ? undefined : (
                  <>
                    {textOf(judgement?.text)}
                    {judgement?.fallback === true ? <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.judgement.fallback)}</span> : null}
                  </>
                )}
              </Line>
            )}
          </div>
        ) : <GroupEmpty resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ④ 素材：标题／来源与链接／发布时间三行（有素材单就取它的两项），七项明细读 materialSheet。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.material} resolveText={resolveText}>
        {anyMaterial ? (
          <div className="post-run__rows">
            <Line labelKey={POST_RUN_TEXT.material.title} resolveText={resolveText} value={textOf(news.title)} missing={missing} />
            {/* 只显示 url：itemId（`item-source:123`）是内部标识，不上屏，也不塞进标题（§12.5）。 */}
            <Line labelKey={POST_RUN_TEXT.material.source} resolveText={resolveText} value={textOf(sheet?.['来源与链接']) !== '' ? textOf(sheet?.['来源与链接']) : textOf(news.url)} missing={missing} />
            <Line
              labelKey={POST_RUN_TEXT.material.publishedAt}
              resolveText={resolveText}
              value={textOf(sheet?.['发布时间']) !== '' ? textOf(sheet?.['发布时间']) : (textOf(news.publishedAt) === '' ? '' : timeOf(textOf(news.publishedAt)))}
              missing={missing}
            />
            {MATERIAL_ROWS.map((row) => (
              <Line key={row.key} labelKey={row.labelKey} resolveText={resolveText} value={textOf(sheet?.[row.key])} missing={missing} />
            ))}
          </div>
        ) : <GroupAbsent mode={missing} resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ⑤ 开工前：12 行定长、顺序固定，项名走 canonical 名单，值读契约的 prep。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.prep} metaText={String(PREP_NAMES.length)} resolveText={resolveText}>
        <div className="post-run__rows">
          {prepValues.map((entry) => (
            <Line
              key={entry.name}
              labelKey={PREP_LABEL_KEYS[entry.name]}
              resolveText={resolveText}
              value={entry.value !== '' ? entry.value : (entry.name === '素材' ? textOf(news.title) : '')}
              missing={missing}
            />
          ))}
        </div>
      </ExpandedGroup>

      {/* ⑥ 大纲：六段读契约 outline（三拍／五段不再画——契约里没有，变长项没有就不画）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.outline} resolveText={resolveText}>
        {anyOutline ? (
          <div className="post-run__rows">
            {OUTLINE_ROWS.map((row) => (
              <Line key={row.key} labelKey={row.labelKey} resolveText={resolveText} value={textOf(outline?.[row.key])} missing={missing} />
            ))}
          </div>
        ) : <GroupAbsent mode={missing} resolveText={resolveText} />}
      </ExpandedGroup>
      </>
      )}

      {/* ⑦ 审稿：新单一行终审（reviews.final）；旧记录兼容旧三行 card/draft/title。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.review} resolveText={resolveText}>
        {anyReview ? (
          <div className="post-run__rows">
            {reviewRows.map((row) => {
              const entry = reviews?.[row.key]
              const verdict = textOf(entry?.verdict)
              const reason = textOf(entry?.reason)
              const rounds = textOf(entry?.rounds)
              /** 审稿行去重：reason 真带着判决词（「过（第 2 次审）」）就只留它，带边界判定见 reviewLineTextOf。 */
              const reviewText = reviewLineTextOf(verdict, reason)
              return (
                <Line key={row.key} labelKey={row.labelKey} resolveText={resolveText} value={reviewText} missing={missing}>
                  {(verdict === '' && reason === '') ? undefined : (
                    <>
                      {reviewText}
                      {rounds === '' ? null : (
                        <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.products.roundN, { n: rounds })}</span>
                      )}
                    </>
                  )}
                </Line>
              )
            })}
          </div>
        ) : <GroupAbsent mode={missing} resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ⑧ 回执：六行定长（爆点／判断／依据／反证／失效条件／身份），值原文、可多行、不截断。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.receipt} metaText={String(RECEIPT_ITEMS.length)} resolveText={resolveText}>
        {receipt === null || (receipt !== undefined && receiptBlank) ? (
          receipt === null
            ? <GroupEmpty resolveText={resolveText} />
            : (
              <div className="post-run__rows">
                {receiptValues.map((entry) => (
                  <Line key={entry.item} labelKey={entry.labelKey} resolveText={resolveText} value="" missing="run" />
                ))}
              </div>
            )
        ) : (
          <div className="post-run__rows">
            {receiptValues.map((entry) => (
              <Line key={entry.item} labelKey={entry.labelKey} resolveText={resolveText} value={entry.value} missing={receiptMissing} />
            ))}
          </div>
        )}
      </ExpandedGroup>

      {/* ⑨ 发布：渠道／时刻／用时／手机状态（失败原因填进手机那一格）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.deliver} resolveText={resolveText}>
        <div className="post-run__rows">
          {/* 渠道读契约的稳定 key（现在只有 `phone`）并翻成人话；没有投递记录就「未记录」，不许自己编一个渠道。 */}
          <Line labelKey={POST_RUN_TEXT.deliver.channel} resolveText={resolveText} value={delivery?.channel === 'phone' ? resolveText(POST_RUN_TEXT.deliver.channelPhone) : ''} />
          <Line labelKey={POST_RUN_TEXT.deliver.at} resolveText={resolveText} value={textOf(delivery?.at) === '' ? '' : timeOf(textOf(delivery?.at))} />
          <Line labelKey={POST_RUN_TEXT.deliver.elapsed} resolveText={resolveText} value={secondsText(payload.seconds)} />
          {/* 投递是**另一条轴**：四值各写各的，失败原因跟在后面；没有投递记录就是「未记录」。 */}
          <Line
            labelKey={POST_RUN_TEXT.statusPhone}
            resolveText={resolveText}
            value={(() => {
              const display = phonePushDisplayOf({ delivery, readyPush: payload.readyPush })
              const text = display.key === undefined ? '' : resolveText(POST_RUN_TEXT.deliverState[display.key])
              if (text === '' || display.key === undefined) return ''
              return display.key === 'failed' && display.reason !== ''
                ? `${text}（${display.reason}）`
                : text
            })()}
          />
        </div>
      </ExpandedGroup>

      {/* ⑧附 失败四件：只在失败单出现（语义上不存在就不画，属 A 的例外），四件定长。 */}
      {failed ? (
        <ExpandedGroup titleKey={POST_RUN_TEXT.group.fail} metaText="4" resolveText={resolveText}>
          <div className="post-run__rows">
            <Line labelKey={POST_RUN_TEXT.fail.code} resolveText={resolveText} value={textOf(payload.fail?.code)} />
            <Line labelKey={POST_RUN_TEXT.fail.group} resolveText={resolveText} value={textOf(payload.fail?.group) !== '' ? textOf(payload.fail?.group) : groupName} />
            <Line
              labelKey={POST_RUN_TEXT.fail.step}
              resolveText={resolveText}
              value={(() => {
                const raw = textOf(payload.fail?.step) !== '' ? textOf(payload.fail?.step) : textOf(payload.detail)
                if (raw === '') return ''
                // 中文步骤名原样上屏；像 `preparing`／`Q0` 这类码查表翻成人话，查不到写「未知步骤」，原码不上屏。
                if (/[\u4e00-\u9fa5]/u.test(raw)) return raw
                return POST_STEP_LABELS[raw] ?? resolveText(POST_RUN_TEXT.fail.stepUnknown)
              })()}
            />
            <Line labelKey={POST_RUN_TEXT.fail.last} resolveText={resolveText} value={textOf(payload.fail?.last) !== '' ? textOf(payload.fail?.last) : textOf(delivery?.reason)} />
          </div>
        </ExpandedGroup>
      ) : null}
    </div>
  )
}
