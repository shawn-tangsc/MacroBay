import type { ReactElement } from 'react'

import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'
import type { HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'

import { useDerivativesText } from '../../i18n'
import './dogHallDetail.css'

/**
 * 戌狗（zodiac-dog）分析记录的殿详情内容页（用户 2026-12-25，规格 v1）。
 *
 * 壳（头像、标题、状态药丸、关闭键）由平台画；这里只交内容区：
 * - 正文就是 `detail.analysisBody.paragraphs` 原文，不改写、不截断；新记录是一段自然的话，
 *   旧记录的四段正文也照原样逐段显示；
 * - `triggerReason`（平台给的人话）作为触发来源跟在一段正文之后；
 * - 最新一行在跑 → 平台 LoadingState，不画伪结论；
 * - 正文已过保留期 / 正文在另一份库里 → 平台 StateView 空态，写明读不到的原因；
 * - 读失败 / 无正文 → 退回壳的默认块，不画空白冒充有结论。
 */

type ParagraphsSource = Readonly<{ analysisBody?: Readonly<{ paragraphs: readonly string[]; triggerReason?: string }> }>

/** 只收非空段落：空串不占一行，顺序不变。 */
export function dogHallParagraphsOf(detail: HallDetailView): readonly string[] {
  const paragraphs = (detail as ParagraphsSource).analysisBody?.paragraphs
  if (!Array.isArray(paragraphs)) return []
  return paragraphs.filter((paragraph): paragraph is string => typeof paragraph === 'string' && paragraph.trim() !== '')
}

/** 触发来源是平台翻好的人话；空白当没有，不印空标签。 */
export function dogHallTriggerReasonOf(detail: HallDetailView): string | undefined {
  const reason = (detail as ParagraphsSource).analysisBody?.triggerReason
  return typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : undefined
}

/** 最新一行（`items` 已按 revision / seq 升序，最后一项即抽屉头与卡片看的那一版）。 */
export function dogHallLatestItemOf(detail: HallDetailView): HallDetailView['items'][number] | undefined {
  return detail.items[detail.items.length - 1]
}

function DogHallDetailContent({ paragraphs, triggerReason }: Readonly<{
  paragraphs: readonly string[]
  triggerReason: string | undefined
}>): ReactElement {
  const { resolve } = useDerivativesText()
  const triggerLine = triggerReason === undefined ? '' : resolve('doghall.triggerLine', { reason: triggerReason })
  return (
    <div className="dog-hall-detail">
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="dog-hall-detail__paragraph">{paragraph}</p>
      ))}
      {triggerLine === '' ? null : <p className="dog-hall-detail__trigger">{triggerLine}</p>}
    </div>
  )
}

function DogHallRunning(): ReactElement {
  const { resolve } = useDerivativesText()
  return <LoadingState layout="inline" size="sm" label={resolve('doghall.running')} />
}

/** 正文已过保留期 / 正文在另一份库里：平台空态 + 本包标题与原因句，不给动作。 */
function DogHallBodyUnavailable({ detail }: Readonly<{ detail: HallDetailView }>): ReactElement {
  const { resolve } = useDerivativesText()
  if (detail.bodyState === 'expired') {
    const days = detail.bodyRetentionDays
    if (days !== undefined) {
      return (
        <StateView
          state="empty"
          reasonCode="nothing-in-window"
          size="md"
          productTitle={{ key: 'doghall.expiredTitle', resolve }}
          productReason={{ key: 'doghall.expiredReason', params: { days: String(days) }, resolve }}
        />
      )
    }
    return (
      <StateView
        state="empty"
        reasonCode="nothing-in-window"
        size="md"
        productTitle={{ key: 'doghall.expiredTitle', resolve }}
        productReason={{ key: 'doghall.expiredReasonNoDays', resolve }}
      />
    )
  }
  return (
    <StateView
      state="empty"
      reasonCode="nothing-in-window"
      size="md"
      productTitle={{ key: 'doghall.unknownTitle', resolve }}
      productReason={{ key: 'doghall.unknownReason', resolve }}
    />
  )
}

/** 由产品页面模块显式调用（与子鼠 / 寅虎同形）；能力包不 import 产品。 */
export function registerDogHallDetail(): void {
  registerHallDetailContent('zodiac-dog', (detail, resolveText) => {
    if (dogHallLatestItemOf(detail)?.status === 'running') return <DogHallRunning />
    const paragraphs = dogHallParagraphsOf(detail)
    if (paragraphs.length > 0) {
      return <DogHallDetailContent paragraphs={paragraphs} triggerReason={dogHallTriggerReasonOf(detail)} />
    }
    if (detail.bodyState === 'expired' || detail.bodyState === 'unknown') {
      return <DogHallBodyUnavailable detail={detail} />
    }
    return resolveHallDetailDefault('zodiac-dog')?.(detail, resolveText) ?? null
  })
}
