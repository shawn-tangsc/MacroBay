/**
 * 青尾 / 墨尾终端行的纯派生（v2 app.js 的 qingLines / moLines 1:1 转写）。
 *
 * 缺的字段整行不列、不印内部码；所有标签与模板走文案表，数据值来自快照。
 */
import {
  bazaarKey,
  bazaarHotKindText,
  bazaarNewsKindText,
  bazaarSourceText,
  formatBazaarNumber,
  type BazaarDeckItem,
  type BazaarResolveText
} from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

export type BazaarTerminalLine = Readonly<{ label: string; value: string }>

function hostOf(url: string): string {
  const match = /^https?:\/\/([^/]+)/u.exec(url)
  return match?.[1] ?? url
}

export function bazaarMonkeyStatusText(item: BazaarDeckItem | undefined, resolveText: BazaarResolveText): string {
  if (item === undefined) return resolveText(bazaarKey('stage.statusIdle'))
  if (item.kind === 'hot') {
    return resolveText(bazaarKey('stage.statusHot'), {
      rank: item.item.rank,
      tag: item.item.tag.replace(/^#/u, '')
    })
  }
  return resolveText(bazaarKey('stage.statusNews'), { title: item.item.title })
}

export function bazaarQingLines(
  item: BazaarDeckItem,
  resolveText: BazaarResolveText,
  time: BazaarTime
): readonly BazaarTerminalLine[] {
  const t = (path: string, params?: Readonly<Record<string, string | number>>): string =>
    resolveText(bazaarKey(path), params)
  const dash = t('common.dash')
  if (item.kind === 'hot') {
    const hot = item.item
    const lines: BazaarTerminalLine[] = [
      { label: t('terminal.qing.source'), value: t('terminal.qing.sourceHot', { rank: hot.rank }) },
      { label: t('terminal.qing.topic'), value: hot.tag },
      { label: t('terminal.qing.discussing'), value: formatBazaarNumber(hot.discussing, time.locale) }
    ]
    if (hot.url !== null && hot.url !== '') {
      lines.push({ label: t('terminal.qing.link'), value: t('terminal.qing.linkHot') })
    }
    lines.push({ label: t('terminal.qing.handover'), value: t('terminal.qing.toMo') })
    return lines
  }
  const news = item.item
  const source = bazaarSourceText(news.source, resolveText)
  const lines: BazaarTerminalLine[] = [{
    label: t('terminal.qing.source'),
    value: t('terminal.qing.sourceLine', {
      source: source === '' ? dash : source,
      time: time.dateTime(news.publishedAt)
    })
  }]
  if (news.bodyExcerpt !== '') {
    const excerpt = news.bodyExcerpt.replace(/\s+/gu, ' ').trim()
    lines.push({
      label: t('terminal.qing.excerpt'),
      value: excerpt.slice(0, 44) + (excerpt.length > 70 ? '…' : '')
    })
  } else if (news.bodyState === 'failed') {
    lines.push({ label: t('terminal.qing.body'), value: t('terminal.qing.bodyFailed') })
  } else if (news.bodyState === 'too-short') {
    lines.push({ label: t('terminal.qing.body'), value: t('terminal.qing.bodyShort') })
  }
  if (news.url !== null && news.url !== '') {
    lines.push({
      label: t('terminal.qing.link'),
      value: t('terminal.qing.linkGot', { host: hostOf(news.url) })
    })
  }
  if (news.bodyChars !== null) {
    lines.push({ label: t('terminal.qing.chars'), value: String(news.bodyChars) })
  }
  lines.push({ label: t('terminal.qing.handover'), value: t('terminal.qing.toMo') })
  return lines
}

export function bazaarMoLines(
  item: BazaarDeckItem,
  resolveText: BazaarResolveText
): readonly BazaarTerminalLine[] {
  const t = (path: string, params?: Readonly<Record<string, string | number>>): string =>
    resolveText(bazaarKey(path), params)
  const dash = t('common.dash')
  if (item.kind === 'hot') {
    const hot = item.item
    const interpretation = hot.interpretation ?? ''
    const first = interpretation.split('\n').find((line) => line.includes('争')) ?? interpretation.split('\n')[0] ?? ''
    const kind = bazaarHotKindText(hot.eventKind, resolveText)
    const lines: BazaarTerminalLine[] = [
      { label: t('terminal.mo.kind'), value: kind === '' ? dash : kind },
      { label: t('terminal.mo.importance'), value: hot.importance === null ? dash : String(hot.importance) },
      {
        label: t('terminal.mo.draft'),
        value: first.replace(/^#+\s*/u, '').slice(0, 44) + (first.length > 44 ? '…' : '')
      },
      { label: t('terminal.mo.handover'), value: t('terminal.mo.toMonkey') }
    ]
    return lines
  }
  const news = item.item
  const lines: BazaarTerminalLine[] = []
  const fact = (news.fact ?? news.interpretationFact ?? '').trim()
  if (fact !== '') {
    lines.push({
      label: t('terminal.mo.fact'),
      value: fact.slice(0, 44) + (fact.length > 64 ? '…' : '')
    })
  }
  const kind = bazaarNewsKindText(news.eventKind, resolveText)
  if (kind !== '') lines.push({ label: t('terminal.mo.kind'), value: kind })
  if (news.magnitude !== null) {
    lines.push({
      label: t('terminal.mo.magnitude'),
      value: t('terminal.mo.magnitudeValue', { n: news.magnitude })
    })
  }
  if (news.audience !== null && news.audience !== '') {
    lines.push({
      label: t('terminal.mo.audience'),
      value: news.audience.slice(0, 24) + (news.audience.length > 24 ? '…' : '')
    })
  }
  lines.push({ label: t('terminal.mo.handover'), value: t('terminal.mo.toMonkey') })
  return lines
}
