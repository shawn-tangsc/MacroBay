/**
 * 巳蛇 · 新闻编辑部 — 班组 6 工位的静态内容模型（22:23 设计源 app.js 的等价派生）。
 *
 * 静态阶段照设计的打字/工位动画跑：内容文字取自已发定稿正文与固定步骤文案，全部走文案键；
 * 数据接入阶段整文件删除/替换为真实的当前棒读数。
 */
import {
  NEWSROOM_STEPS,
  newsroomKey,
  stepActionOf,
  stepNameOf,
  stepNoText,
  stepOf,
  whoTextOf,
  type NewsroomResolveText,
  type NewsroomStaticSnapshot,
  type NewsroomStep
} from './newsroomModel'

export type NewsroomCrewId = 'bai' | 'cang' | 'qing' | 'mo' | 'jin' | 'yin'

export type NewsroomCrewMember = Readonly<{
  id: NewsroomCrewId
  kind: 'desk' | 'chain'
}>

export const NEWSROOM_CREW: readonly NewsroomCrewMember[] = Object.freeze([
  Object.freeze({ id: 'bai' as const, kind: 'desk' as const }),
  Object.freeze({ id: 'cang' as const, kind: 'chain' as const }),
  Object.freeze({ id: 'qing' as const, kind: 'desk' as const }),
  Object.freeze({ id: 'mo' as const, kind: 'chain' as const }),
  Object.freeze({ id: 'jin' as const, kind: 'desk' as const }),
  Object.freeze({ id: 'yin' as const, kind: 'desk' as const })
])

export const NEWSROOM_DESK_ORDER: readonly NewsroomCrewId[] = Object.freeze(['bai', 'qing', 'jin', 'yin'])

export const NEWSROOM_DESK_INTERVAL_MS: Readonly<Record<'bai' | 'qing' | 'jin' | 'yin', number>> = Object.freeze({
  bai: 5200, qing: 4300, jin: 6100, yin: 7400
})

export const NEWSROOM_DESK_SPEED_MS: Readonly<Record<'bai' | 'qing' | 'jin' | 'yin', number>> = Object.freeze({
  bai: 30, qing: 36, jin: 42, yin: 30
})

export type CrewLine = Readonly<{ labelKey: string; value: string }>
export type CrewContent = Readonly<{ status: string; lines: readonly CrewLine[] }>

type DemoText = Readonly<{
  title: string
  paras: readonly string[]
  S: (index: number) => string
  P: (index: number) => string
}>

function cut(value: string, limit: number): string {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function mod(value: number, length: number): number {
  return length === 0 ? 0 : ((value % length) + length) % length
}

function demoTextOf(snapshot: NewsroomStaticSnapshot): DemoText {
  const post = snapshot.published.find((item) => item.id === snapshot.featured.basedOnPostId) ?? snapshot.published[0]
  const source = post?.bodyText || snapshot.featured.bodyExcerpt
  const paras = source.split(/\n+/u).map((para) => para.trim()).filter((para) => para !== '')
  const sents = paras
    .flatMap((para) => para.split(/(?<=[。！？；…😳😤])/u))
    .map((sent) => sent.trim())
    .filter((sent) => sent.length > 3)
  return {
    title: snapshot.featured.title,
    paras,
    S: (index: number) => sents[mod(index, sents.length)] ?? '',
    P: (index: number) => paras[mod(index, paras.length)] ?? ''
  }
}

function line(label: string, value: string): CrewLine {
  return { labelKey: newsroomKey(`crew.labels.${label}`), value }
}

function prevOf(who: NewsroomStep['who'], index: number): number {
  for (let k = index; k >= 0; k -= 1) if (stepOf(k).who === who) return k
  return -1
}

function nextOf(who: NewsroomStep['who'], index: number): number {
  for (let k = index + 1; k < NEWSROOM_STEPS.length; k += 1) if (stepOf(k).who === who) return k
  return -1
}

function cangContent(stepIndex: number, snapshot: NewsroomStaticSnapshot, demo: DemoText, t: NewsroomResolveText): CrewContent {
  const step = stepOf(stepIndex)
  const material = stepOf(1)
  const materialName = stepNameOf(material, t)
  const stepName = stepNameOf(step, t)
  if (step.who === 'cang') {
    return {
      status: t(newsroomKey('crew.chain.cang.submitStep'), { step: stepName }),
      lines: [
        line('thisStep', t(newsroomKey('crew.chain.cang.thisStep'), { step: stepName, action: stepActionOf(step, t) })),
        line('material', demo.title),
        line('original', cut(demo.S(0), 60)),
        line('check', cut(demo.S(1), 60)),
        line('recheck', cut(demo.S(2), 60)),
        line('quote', cut(demo.S(3), 60)),
        line('deliver', t(newsroomKey('crew.chain.cang.deliver'))),
        line('rule', t(newsroomKey('crew.chain.cang.rule')))
      ]
    }
  }
  if (stepIndex === 0) {
    return {
      status: t(newsroomKey('crew.chain.cang.prep')),
      lines: [
        line('material', demo.title),
        line('original', cut(demo.S(0), 60)),
        line('check', cut(demo.S(1), 60)),
        line('recheck', cut(demo.S(2), 60)),
        line('quote', cut(demo.S(3), 60)),
        line('nextStep', t(newsroomKey('crew.chain.cang.next'), { step: materialName }))
      ]
    }
  }
  return {
    status: t(newsroomKey('crew.chain.cang.organize')),
    lines: [
      line('handed', t(newsroomKey('crew.chain.cang.handed'), { step: materialName, n: stepNoText(1, t) })),
      line('supplement', cut(demo.S(stepIndex + 1), 60)),
      line('recheck', cut(demo.S(stepIndex + 3), 60)),
      line('quote', cut(demo.S(stepIndex + 5), 60)),
      line('compare', cut(demo.S(stepIndex + 7), 60)),
      line('currentStep', t(newsroomKey('crew.chain.mo.current'), {
        who: whoTextOf(step.who, t), step: stepName
      }))
    ]
  }
}

function moMineLines(stepKey: string, snapshot: NewsroomStaticSnapshot, demo: DemoText, t: NewsroomResolveText): readonly CrewLine[] {
  switch (stepKey) {
    case 'candidates':
      return [line('body', cut(demo.P(0), 70)), line('continuation', cut(demo.P(1), 60))]
    case 'kickoff':
      return [
        line('card', t(newsroomKey('crew.chain.mo.card'))),
        line('required', t(newsroomKey('crew.chain.mo.required'))),
        line('body', cut(demo.P(0), 70))
      ]
    case 'outline':
      return [
        line('outline', t(newsroomKey('crew.chain.mo.outline'))),
        line('skeleton', t(newsroomKey('crew.chain.mo.skeleton'))),
        line('body', cut(demo.P(1), 70))
      ]
    case 'body':
      return [
        line('body', cut(demo.P(0), 80)),
        line('continue', cut(demo.P(1), 80)),
        line('continue', cut(demo.P(2), 80))
      ]
    case 'title':
      return [line('title', demo.title), line('body', cut(demo.P(0), 70))]
    default:
      return []
  }
}

function moContent(stepIndex: number, snapshot: NewsroomStaticSnapshot, demo: DemoText, t: NewsroomResolveText): CrewContent {
  const step = stepOf(stepIndex)
  const stepName = stepNameOf(step, t)
  const currentStepLine = (): CrewLine => line('currentStep', t(newsroomKey('crew.chain.mo.current'), {
    who: whoTextOf(step.who, t), step: stepName
  }))
  if (step.who === 'mo') {
    return {
      status: t(newsroomKey('crew.chain.mo.writingStep'), { step: stepName }),
      lines: [
        line('thisStep', t(newsroomKey('crew.chain.cang.thisStep'), { step: stepName, action: stepActionOf(step, t) })),
        ...moMineLines(step.key, snapshot, demo, t),
        line('deliver', t(newsroomKey('crew.chain.mo.handover')))
      ]
    }
  }
  const next = nextOf('mo', stepIndex)
  const prev = prevOf('mo', stepIndex)
  if (next < 0) {
    return {
      status: t(newsroomKey('crew.chain.mo.finalCheck')),
      lines: [
        line('handed', t(newsroomKey('crew.chain.mo.finalTitle'), { title: demo.title })),
        line('check', cut(demo.P(0), 70)),
        line('recheck', cut(demo.P(1), 70)),
        line('wrap', cut(demo.P(demo.paras.length - 1), 60)),
        {
          labelKey: newsroomKey('crew.labels.currentStep'),
          value: t(newsroomKey('crew.chain.mo.current'), {
            who: whoTextOf(stepOf(10).who, t),
            step: stepNameOf(stepOf(10), t)
          })
        }
      ]
    }
  }
  const nextStep = stepOf(next)
  const nextName = stepNameOf(nextStep, t)
  const first = prev >= 0
    ? line('handed', t(newsroomKey('crew.chain.mo.handed'), {
      step: stepNameOf(stepOf(prev), t), n: stepNoText(prev, t)
    }))
    : line('sameOrder', demo.title)
  return {
    status: t(newsroomKey('crew.chain.mo.prepareNext'), { step: nextName }),
    lines: [
      first,
      line('nextStep', t(newsroomKey('crew.chain.mo.nextStep'), { step: nextName, action: stepActionOf(nextStep, t) })),
      line('prep', cut(demo.P(0), 70)),
      line('prep', cut(demo.P(1), 70)),
      line('prep', cut(demo.P(2), 60)),
      currentStepLine()
    ]
  }
}

/** 苍鳞/墨鳞：只保留两行——第一行落定、最后一行持续打字（与设计 chainLines 相同）。 */
export function chainLinesOf(content: CrewContent, snapshot: NewsroomStaticSnapshot): readonly CrewLine[] {
  const demoTitle = snapshot.featured.title
  const bodyKeys = ['original', 'check', 'recheck', 'quote', 'supplement', 'compare', 'prep', 'body', 'continuation', 'continue', 'wrap']
    .map((label) => newsroomKey(`crew.labels.${label}`))
  const lines = content.lines
  const lastIndex = lines.length - 1
  const last = lines[lastIndex] as CrewLine
  const bodyLines = lines.filter((item) => bodyKeys.includes(item.labelKey))
  const typing = bodyKeys.includes(last.labelKey) ? last : (bodyLines[bodyLines.length - 1] ?? last)
  let first = lines.find((item, index) => index !== lastIndex && item !== typing
    && bodyKeys.includes(item.labelKey) && item.value !== typing.value)
  if (first === undefined) first = line('sameOrder', demoTitle)
  if (first.labelKey === newsroomKey('crew.labels.material') || first.labelKey === newsroomKey('crew.labels.sameOrder')) {
    first = line('sameOrder', demoTitle)
  }
  return [first, typing]
}

function titlesOf(snapshot: NewsroomStaticSnapshot): readonly string[] {
  return snapshot.published.map((post) => post.title).filter((title) => title !== '')
}

function titleAt(titles: readonly string[], index: number, offset: number): string {
  return titles.length === 0 ? '' : (titles[mod(index + offset, titles.length)] ?? '')
}

/** 四个 desk 工位按自己的节奏循环（k 每次 +1）。 */
export function deskContentOf(
  id: 'bai' | 'qing' | 'jin' | 'yin',
  k: number,
  snapshot: NewsroomStaticSnapshot,
  t: NewsroomResolveText
): CrewContent {
  const titles = titlesOf(snapshot)
  const statusLabel = t(newsroomKey(`crew.desk.${id}.status.${k % 3}`))
  const labelKeyA = newsroomKey(`crew.desk.${id}.labelA`)
  const labelKeyB = newsroomKey(`crew.desk.${id}.labelB`)
  const make = (labelKey: string, value: string): CrewLine => ({ labelKey, value })
  switch (id) {
    case 'bai':
      return {
        status: statusLabel,
        lines: [
          make(labelKeyA, t(newsroomKey('crew.desk.bai.lineA'), { title: titleAt(titles, k, 1) })),
          make(labelKeyB, t(newsroomKey('crew.desk.bai.lineB'), {
            n: k + 3, title: cut(titleAt(titles, k, 4), 18)
          }))
        ]
      }
    case 'qing':
      return {
        status: statusLabel,
        lines: [
          make(labelKeyA, t(newsroomKey('crew.desk.qing.lineA'), { title: titleAt(titles, k, 2) })),
          make(labelKeyB, t(newsroomKey('crew.desk.qing.lineB'), { n: k + 1 }))
        ]
      }
    case 'jin':
      return {
        status: statusLabel,
        lines: [
          make(labelKeyA, t(newsroomKey('crew.desk.jin.lineA'), { title: titleAt(titles, k, 5) })),
          make(labelKeyB, t(newsroomKey('crew.desk.jin.lineB'), { n: k + 2 }))
        ]
      }
    case 'yin':
      return {
        status: statusLabel,
        lines: [
          make(labelKeyA, t(newsroomKey('crew.desk.yin.lineA'), { title: titleAt(titles, k, 3) })),
          make(labelKeyB, t(newsroomKey('crew.desk.yin.lineB'), { n: k + 1 }))
        ]
      }
  }
}

/** 苍鳞/墨鳞在当前步的完整内容（label/value 已解析，行对象仍带键供 typing 选择）。 */
export function chainContentOf(
  id: 'cang' | 'mo',
  stepIndex: number,
  snapshot: NewsroomStaticSnapshot,
  t: NewsroomResolveText
): CrewContent {
  const demo = demoTextOf(snapshot)
  const content = id === 'cang'
    ? cangContent(stepIndex, snapshot, demo, t)
    : moContent(stepIndex, snapshot, demo, t)
  const lines = id === 'cang' || id === 'mo' ? chainLinesOf(content, snapshot) : content.lines
  return { status: content.status, lines }
}

export function crewStatusLabelsForDesk(id: 'bai' | 'qing' | 'jin' | 'yin', k: number, t: NewsroomResolveText): string {
  return t(newsroomKey(`crew.desk.${id}.status.${k % 3}`))
}

export function crewRoleText(id: NewsroomCrewId, t: NewsroomResolveText): string {
  return t(newsroomKey(`role.${id}`))
}

export function crewPostText(id: NewsroomCrewId, t: NewsroomResolveText): string {
  return t(newsroomKey(`crew.post.${id}`))
}

export function crewGlyphText(id: NewsroomCrewId, t: NewsroomResolveText): string {
  return t(newsroomKey(`crew.glyph.${id}`))
}

export function crewChainSuffix(t: NewsroomResolveText): string {
  return t(newsroomKey('crew.chainSuffix'))
}

export function crewStatusBusyText(t: NewsroomResolveText): string {
  return t(newsroomKey('crew.statusBusy'))
}
