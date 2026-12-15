import { createPortal } from 'react-dom'
import { useCallback, useEffect, useMemo } from 'react'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { allAgentRoles } from '../../../../contracts/agentRoles'
import type { PostRunSource } from '../../../../contracts/postRunSource'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogReader'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '../../../../service/intelligence/store/workLogFacts'
import { actorAvatarOf } from './avatars'
import { actorColorOf, actorRingStyleOf } from './zodiacHallActorColors'
import { cardHeadAndSubjectOf } from './zodiacHallCardLines'
import { detailKindOf, resolveZodiacHallDetailContent } from './zodiacHallDetailRegistry'
import { lastProgressOf, monitorPillStateOf } from './zodiacHallMonitor'
import { HALL_TEXT_KEYS, statusKey, toneOf } from './zodiacHallText'
import { concludedStatusOf, latestWorkLogItemOf, postConclusionOf, runConclusionOf } from './postRunOutcome'
// 内容页由模块自己登记（默认实现在前、业务覆盖在后）：抽屉直接拉一次，
// 不靠「别的文件恰好先 import 过」——单挂抽屉时内容槽不能是空的。
import './zodiacHallDetailDefaults'
import './zodiacHallDetailModules'
import { POST_RUN_TEXT } from './postRunDetail/postRunDetailText'
import { StatusPill } from '@platform/ui/components/status-pill'
import './taskDetailDrawer.css'

/**
 * 详情抽屉（用户 2026-12-12 定）：点击一条工作 → **页面级**的另一个抽屉（不是殿区域里的展开）。
 *
 * 边界：
 * 1. 挂在 `document.body` 上（portal），所以它不属于殿的 DOM 子树，殿的宽度/位置/滚动都不受影响。
 * 2. 里面**只有骨架**：22px 真头像 + 色环、标题（与卡片第一行同源）、右上关闭、空的内容槽。
 *    状态链、正文、记录内容、出处都由模块通过 `zodiacHallDetailRegistry` 注册，壳不认识它们。
 * 3. 没有注册内容时，内容槽**什么都不画**（不写占位字、不画虚线）。
 */
export function TaskDetailDrawer(props: Readonly<{
  detail: WorkLogDetail | null
  resolveText: (key: string, vars?: Record<string, string>) => string
  onClose: () => void
  /**
   * 底部固定动作栏（2026-12-12）：**不传就不渲染**——不占位、不留白框。
   * 现在没有调用方传它（手动发送按钮用户说后面再说），槽先留出来。
   */
  footer?: React.ReactNode
  /**
   * 这一单的账（发帖单才有）：抽屉头那颗药丸与殿列表那一行用**同一个投影**判结论
   * （`runConclusionOf` + `concludedStatusOf`），不许两处各判一次（用户 2026-12-14）。
   * 不传＝没有账可读，退回工作记录自己的状态。
   */
  account?: PostRunSource | null
  /**
   * 时刻格式化（读者时区）：不传就按平台时钟格式（今天只给时间、跨天给日期+时间）。
   * 「最后进展」那一行必须与列表同一口径，不许这里另写一套。
   */
  timeOf?: (iso: string) => string
}>): React.ReactElement | null {
  const { detail, resolveText, onClose, account } = props
  const timeZone = useShellTimeZone()
  const timeOf = props.timeOf ?? ((iso: string) => formatShellClock(iso, { timeZone }) ?? '')
  /** 参数替换在这里做一次（`resolveText` 只解析键，不认 `{time}`）。 */
  const set = (key: string, params?: Record<string, string | number>): string => {
    const raw = resolveText(key, params as Record<string, string> | undefined)
    if (params === undefined) return raw
    return Object.entries(params).reduce((text, [name, value]) => text.split(`{${name}}`).join(String(value)), raw)
  }
  /**
   * 头读**最新一版**（用户 2026-12-14：抽屉头「进行中」、殿行「失败」——头读的是第 12 版，
   * 殿行读的是第 14 版）。同一个函数也用于内容区选版，一处判「哪一版是当前」。
   */
  const item = detail === null ? undefined : latestWorkLogItemOf(detail.items)
  const concludedStatus = item === undefined ? undefined : concludedStatusOf(item.status, runConclusionOf({ account }))
  /**
   * 兜底监看（用户 2026-12-14）：顶部药丸与殿行同一个判据；「最后进展」给时刻，
   * `active` 时 `monitor.reason` 就是「为什么算进展」。
   */
  const monitorPill = item === undefined
    ? undefined
    : monitorPillStateOf({ itemStatus: item.status, ...(item.monitor === undefined ? {} : { monitor: item.monitor }) })
  const lastProgress = item === undefined
    ? undefined
    : lastProgressOf({ itemStatus: item.status, ...(item.monitor === undefined ? {} : { monitor: item.monitor }) })
  const progressAt = lastProgress === undefined ? '' : timeOf(lastProgress.at).trim()
  const progressText = lastProgress === undefined || progressAt === ''
    ? ''
    : [set(HALL_TEXT_KEYS.lastProgress, { time: progressAt }), lastProgress.reason]
      .filter((part) => part !== '')
      .join(' · ')
  /**
   * 生成帖子这一页的头部药丸只表达**稿**（用户 2026-12-14）：有成品＝成稿成功，
   * 投递失败是另一条轴，不改这颗药丸。
   */
  const postConclusion = item === undefined || !item.workKey.startsWith('postgen:')
    ? undefined
    : postConclusionOf({ payload: item.payload, status: item.status })

  const onKey = useCallback((event: KeyboardEvent) => {
    if (event.key === 'Escape') onClose()
  }, [onClose])

  useEffect(() => {
    if (detail === null) return undefined
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [detail, onKey])

  const head = useMemo(() => {
    if (item === undefined) return ''
    const roleTitle = allAgentRoles.find((role) => role.agentId === item.actorKey)?.title ?? item.actorKey
    return cardHeadAndSubjectOf({
      actorKey: item.actorKey,
      roleTitle,
      titleKey: item.titleKey,
      titleParams: item.titleParams,
      resolve: resolveText,
      unavailable: [WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE]
    }).head
  }, [item, resolveText])

  if (detail === null || item === undefined) return null

  /**
   * 内容由模块注册（`zodiacHallDetailRegistry`）：有注册就渲染那一块，没有就空着。
   * 壳不认识具体字段——字段口径归各模块，壳只给位置。
   */
  const renderer = resolveZodiacHallDetailContent(detailKindOf(detail))
  const content = renderer === undefined
    ? null
    : renderer(detail, (key, params) => resolveText(key, params as Record<string, string> | undefined))
  const avatar = actorAvatarOf(item.actorKey)
  const ring = actorRingStyleOf({ actorKey: item.actorKey, enabled: true })
  /**
   * 挂载点：和殿同一个容器（`__panes`），不挂 body。
   * 挂 body + fixed 会盖住左侧主导航与顶部工具栏——用户 2026-12-12：抽屉要和殿同级同位。
   * 找不到容器（单测/嵌入）时才退回 body。
   */
  /**
   * 挂载点（用户 2026-12-12 第三次纠正后定）：
   * 挂成殿的**子节点**——殿所在的 inline 抽屉会把「兄弟」全部置为 inert，
   * 挂在外面就成了看得见点不动（点遮罩与 ✕ 都没反应）。挂进殿自己的子树，交互才有效；
   * 位置靠 `inset: 0` 落在殿的同一块区域里，层级比殿的内容高一档。
   */
  /**
   * 挂到 body + fixed（用户 2026-12-12 第三次明确：**抽屉从左边弹出来**）。
   * 挂 body 时它不在殿那个 inline 抽屉的兄弟集合里，所以不会被 inert；
   * 位置用 fixed 从内容区左缘开始——top 让过顶部工具栏、left 让过左侧图标栏。
   */
  const host = typeof document === 'undefined' ? null : document.body
  return createPortal(
    <>
      {/* 遮罩：盖住内容区（不盖左导航与顶部工具栏），点它关闭；Esc 由 keydown 处理。 */}
      <div className="zodiac-task-detail__mask" onClick={onClose} aria-hidden="true" />
      <aside
      className="zodiac-task-detail"
      role="dialog"
      aria-label={head}
      data-detail-work-key={detail.workKey}
      style={{ ...ring, ['--actor-ring' as string]: actorColorOf(item.actorKey) }}
    >
      <header className="zodiac-task-detail__head">
        <span className="zodiac-task-detail__avatar" aria-hidden="true">
          {avatar === undefined ? null : <img alt="" className="zodiac-task-detail__avatar-img" src={avatar} />}
        </span>
        <span className="zodiac-task-detail__title">{head}</span>
        {/* 标题后面跟状态（用户 2026-12-12）：读者一眼看出这一单成没成，不用翻正文。 */}
        {monitorPill === 'stalled'
          ? <StatusPill tone="warn" labelKey={HALL_TEXT_KEYS.monitorStalled} resolveText={resolveText} />
          : monitorPill === 'active'
            ? <StatusPill tone="info" labelKey={statusKey('running')} resolveText={resolveText} />
            : postConclusion === undefined
              ? <StatusPill labelKey={statusKey(concludedStatus as typeof item.status)} resolveText={resolveText} tone={toneOf(concludedStatus as typeof item.status)} />
              : (
                <StatusPill
                  labelKey={postConclusion === 'ok'
                    ? POST_RUN_TEXT.outcome.ok
                    : postConclusion === 'run' ? POST_RUN_TEXT.outcome.run : postConclusion === 'refused' ? POST_RUN_TEXT.outcome.refused : POST_RUN_TEXT.outcome.fail}
                  resolveText={resolveText}
                  tone={postConclusion === 'ok' ? 'ok' : postConclusion === 'run' ? 'info' : postConclusion === 'refused' ? 'warn' : 'bad'}
                />
              )}
        <button
          type="button"
          className="zodiac-task-detail__close"
          aria-label={resolveText(HALL_TEXT_KEYS.close)}
          onClick={onClose}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </header>
      {/* 内容槽：模块注册后在这里渲染；没有注册就什么都不画（不写占位字）。 */}
      <div className="zodiac-task-detail__body" data-detail-slot="content">
        {/* 兜底监看的「最后进展」（用户 2026-12-14）：在内容（含「过程」组）之上；没有就整行不出现。 */}
        {progressText === '' ? null : <p className="zodiac-task-detail__progress">{progressText}</p>}
        {content}
      </div>
      {/* 底部固定动作栏：不传就不渲染（不占位、不留白框）。 */}
      {props.footer === undefined ? null : (
        <footer className="zodiac-task-detail__footer" data-detail-slot="footer">{props.footer}</footer>
      )}
      </aside>
    </>,
    host as Element
  )
}
