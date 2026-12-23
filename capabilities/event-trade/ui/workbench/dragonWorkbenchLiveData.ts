/**
 * 辰龙工作台 · 已接读口的真实数据（第一阶段只覆盖定价背景 6 格、宏观读数的现成读口）。
 *
 * 只读现有读口：国债收益率快照、政策路径读数、宏观市场快照；不新建 store、不写任何快照。
 * 读不到时在对应字段写「拿不到 / —」，不回退到设计稿示例数字。
 * 利率期望/利率路径/国债表与期限曲线均从同一份读数派生；DXY 走势历史读口尚未接入，图上不画假线。
 */
import { expectationBp } from '@capabilities/macro-research/browser'
import {
  buildUstCurve,
  buildUstRows,
  createMacroRatesSnapshotClient,
  policyPathReadingClient,
  type UstRow,
  type UstRowId
} from '@capabilities/macro-research/ui'
import { createMacroMarketSnapshotClient } from '@capabilities/market-watch/ui'

type RatesSnapshot = Awaited<ReturnType<ReturnType<typeof createMacroRatesSnapshotClient>['query']>>
type MarketSnapshot = Awaited<ReturnType<ReturnType<typeof createMacroMarketSnapshotClient>['query']>>
type PolicyResult = Awaited<ReturnType<typeof policyPathReadingClient.read>>
type PolicyReading = Extract<PolicyResult, { state: 'available' }>['reading']
type CurveMode = 'norm' | 'yield'
type CurveWin = '1m' | '3m' | '1y'

const OUTCOME_LABEL: Readonly<Record<string, string>> = {
  'no-change': '维持',
  'hike-25': '加息 25bp',
  'hike-50-plus': '加息 50bp 或更多',
  'cut-25': '降息 25bp',
  'cut-50-plus': '降息 50bp 或更多'
}
const OUTCOME_COLOR: Readonly<Record<string, string>> = {
  'no-change': 'var(--vio)',
  'hike-25': 'var(--gold)',
  'hike-50-plus': 'var(--bear)',
  'cut-25': 'var(--bull)',
  'cut-50-plus': 'var(--cyan)'
}
const OUTCOME_ORDER = ['no-change', 'hike-25', 'hike-50-plus', 'cut-25', 'cut-50-plus'] as const
const STALENESS_LABEL: Readonly<Record<string, string>> = { live: '实时', delayed: '延迟', stale: '陈旧', unavailable: '不可用' }
const CURVE_LINE_BY_TENOR: Readonly<Record<string, number>> = { '3m': 0, '2y': 1, '5y': 2, '10y': 3, '30y': 4 }
const CURVE_TENOR_BY_LINE = ['3m', '2y', '5y', '10y', '30y'] as const
const MINUS = '−'

const pad2 = (n: number): string => String(n).padStart(2, '0')
function dateParts(ms: number): { md: string; hm: string; hms: string } {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return { md: '—', hm: '—', hms: '—' }
  return {
    md: `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    hm: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
    hms: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  }
}
function parseMs(iso: string | undefined): number | undefined {
  if (iso === undefined) return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : undefined
}
function mdOf(iso: string | undefined): string {
  const ms = parseMs(iso)
  return ms === undefined ? '—' : dateParts(ms).md
}
function hmOf(iso: string | undefined): string {
  const ms = parseMs(iso)
  return ms === undefined ? '—' : dateParts(ms).hm
}
function signed(value: number, digits = 0, unit = ''): string {
  const abs = Math.abs(value).toFixed(digits)
  const sign = value > 0 ? '+' : value < 0 ? MINUS : ''
  return `${sign}${abs}${unit}`
}
function signClass(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return ''
  return value > 0 ? 'c-bear' : 'c-bull'
}
function setText(root: ParentNode, selector: string, text: string): void {
  const el = root.querySelector(selector)
  if (el !== null) el.textContent = text
}
function setTile(tile: Element | null, value: string, change?: string, changeClass?: string): void {
  if (tile === null) return
  const b = tile.querySelector('b')
  if (b !== null) b.textContent = value
  const em = tile.querySelector('em')
  if (em !== null && change !== undefined) {
    em.textContent = change
    em.className = changeClass ?? ''
  }
}
function cardByTitle(root: HTMLElement, needle: string): HTMLElement | undefined {
  return Array.from(root.querySelectorAll<HTMLElement>('#macro .pc-card'))
    .find((card) => (card.querySelector('.pc-h b')?.textContent ?? '').includes(needle))
}

function readingOf(rows: readonly UstRow[], id: UstRowId): Extract<UstRow['availability'], { state: 'values' }> | undefined {
  const row = rows.find((candidate) => candidate.id === id)
  return row?.availability.state === 'values' ? row.availability : undefined
}

function applyRates(root: HTMLElement, snapshot: RatesSnapshot): void {
  const rows = snapshot.state === 'unavailable' ? [] : buildUstRows({ snapshot })
  const tiles = root.querySelectorAll<HTMLElement>('#pricing .tiles > .tile')
  const tenors: ReadonlyArray<readonly [UstRowId, number]> = [['10y', 0], ['2y', 1]]
  for (const [id, tileIndex] of tenors) {
    const avail = readingOf(rows, id)
    if (avail) {
      const d1 = avail.changes.d1
      setTile(tiles[tileIndex] ?? null, `${avail.latest.value.toFixed(2)}%`, d1 === null ? '—' : signed(d1, 0, 'bp'), signClass(d1))
    } else {
      setTile(tiles[tileIndex] ?? null, '拿不到', '—')
    }
  }
  const spread = readingOf(rows, '10y2y')
  if (spread) {
    const d1 = spread.changes.d1
    setTile(tiles[2] ?? null, signed(spread.latest.value, 0, 'bp'), d1 === null ? '—' : signed(d1, 0, 'bp'), signClass(d1))
  } else {
    setTile(tiles[2] ?? null, '拿不到', '—')
  }

  const card = root.querySelector<HTMLElement>('#macro .pc-card.pc-ust')
  if (card === null) return
  const sub = card.querySelector('.pc-sub')
  if (sub !== null) {
    const latestPeriod = rows.map((row) => row.availability.state === 'values' ? row.availability.lastPeriod : undefined)
      .filter((value): value is string => value !== undefined).sort().at(-1)
    sub.textContent = snapshot.state === 'unavailable'
      ? 'FRED · 日频 · 拿不到'
      : snapshot.state === 'empty'
        ? 'FRED · 日频 · 没有读数'
        : `FRED · 日频 · 截至 ${mdOf(latestPeriod)} 收盘`
  }
  const tableRows = card.querySelectorAll<HTMLTableRowElement>('.pc-table tbody tr')
  const rowIds: readonly UstRowId[] = ['3m', '2y', '5y', '10y', '30y', '10y2y', '10y3m', 'real', 'breakeven']
  rowIds.forEach((id, index) => {
    const tr = tableRows[index]
    if (tr === undefined) return
    const cells = tr.querySelectorAll<HTMLTableCellElement>('td')
    const avail = readingOf(rows, id)
    if (!avail) {
      cells.forEach((cell, cellIndex) => {
        if (cellIndex === 0) return
        cell.textContent = '—'
        cell.className = ''
      })
      return
    }
    const latest = avail.latest.kind === 'basis-points'
      ? signed(avail.latest.value, 0, 'bp')
      : `${avail.latest.value.toFixed(2)}%`
    if (cells[1]) cells[1].textContent = latest
    const windows = ['d1', 'w1', 'm1', 'y1'] as const
    windows.forEach((window, offset) => {
      const cell = cells[2 + offset]
      if (!cell) return
      const change = avail.changes[window]
      cell.textContent = change === null ? '—' : signed(change, 0)
      cell.className = signClass(change)
    })
  })
}

function paintUstCurve(root: HTMLElement, rows: readonly UstRow[], mode: CurveMode, win: CurveWin): void {
  const view = buildUstCurve({ rows, range: win, mode: mode === 'norm' ? 'normalized' : 'level' })
  const values = view.series.flatMap((series) => series.values.filter((v): v is number => v !== null))
  const lines = Array.from({ length: 5 }, (_, index) => root.querySelector<SVGPolylineElement>(`#pcCurve${index}`))
  if (values.length === 0 || view.days.length === 0) {
    for (const line of lines) line?.setAttribute('points', '')
    return
  }
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (lo === hi) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.1
  lo -= pad; hi += pad
  const yOf = (v: number): number => 150 - ((v - lo) / (hi - lo)) * 120
  const xOf = (i: number): number => 44 + (628 - 44) * (view.days.length <= 1 ? 0.5 : i / (view.days.length - 1))
  for (let index = 0; index < 5; index += 1) {
    const line = lines[index]
    if (!line) continue
    const series = view.series.find((candidate) => candidate.id === CURVE_TENOR_BY_LINE[index])
    if (series === undefined) { line.setAttribute('points', ''); continue }
    const points: string[] = []
    series.values.forEach((value, i) => {
      if (value === null) return
      points.push(`${Math.round(xOf(i))},${Math.round(yOf(value))}`)
    })
    line.setAttribute('points', points.join(' '))
  }
  const ticks = [hi, lo + (hi - lo) * 2 / 3, lo + (hi - lo) / 3, lo]
  ticks.forEach((tick, i) => {
    const label = root.querySelector(`#pcCurveY${i}`)
    if (label === null) return
    label.textContent = mode === 'norm' ? `${signed(Math.round(tick), 0, 'bp')}` : `${tick.toFixed(2)}%`
  })
  const last = view.days[view.days.length - 1]
  const middle = view.days[Math.floor((view.days.length - 1) / 2)]
  const first = view.days[0]
  setText(root, '#pcCurveX0', mdOf(first))
  setText(root, '#pcCurveX1', mdOf(middle))
  setText(root, '#pcCurveX2', mdOf(last))
}

function paintExpectationChart(card: HTMLElement, reading: PolicyReading): void {
  const svg = card.querySelector<SVGSVGElement>('svg.pc-chart')
  if (svg === null) return
  const probability = reading.probability
  const current = (probability?.series ?? [])
    .map((point) => ({ t: parseMs(point.at), v: expectationBp(point.values) }))
    .filter((point): point is { t: number; v: number } => point.t !== undefined && Number.isFinite(point.v))
  const following = (reading.followingMeeting?.probability.series ?? [])
    .map((point) => ({ t: parseMs(point.at), v: expectationBp(point.values) }))
    .filter((point): point is { t: number; v: number } => point.t !== undefined && Number.isFinite(point.v))
  if (current.length === 0 && following.length === 0) {
    svg.innerHTML = '<text x="320" y="80" text-anchor="middle" class="grid">没有可用序列</text>'
    return
  }
  const all = [...current, ...following]
  const t0 = Math.min(...all.map((point) => point.t))
  const t1 = Math.max(...all.map((point) => point.t))
  const v0 = Math.min(...all.map((point) => point.v))
  const v1 = Math.max(...all.map((point) => point.v))
  const lo = v0 - Math.max(1, (v1 - v0) * 0.1)
  const hi = v1 + Math.max(1, (v1 - v0) * 0.1)
  const xOf = (t: number): number => 34 + (620 - 34) * (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0))
  const yOf = (v: number): number => 125 - (v - lo) / (hi - lo) * 105
  const line = (points: ReadonlyArray<{ t: number; v: number }>): string =>
    points.map((point) => `${Math.round(xOf(point.t))},${Math.round(yOf(point.v))}`).join(' ')
  const area = current.length > 0
    ? `<path d="M${current.map((point) => `${Math.round(xOf(point.t))},${Math.round(yOf(point.v))}`).join(' L')} L${Math.round(xOf(current[current.length - 1]!.t))},125 L${Math.round(xOf(current[0]!.t))},125 Z" fill="url(#pcBand)"></path>`
    : ''
  const ticks = [hi, lo + (hi - lo) * 2 / 3, lo + (hi - lo) / 3, lo]
  const tickY = [23, 58, 93, 128]
  const labels = ticks.map((tick, i) => `<text x="2" y="${tickY[i]}">${signed(Math.round(tick), 0, 'bp')}</text>`).join('')
  const grid = [20, 55, 90, 125].map((y) => `<line class="${y === 125 ? 'axis' : 'grid'}" x1="34" x2="620" y1="${y}" y2="${y}"></line>`).join('')
  const followLine = following.length > 1
    ? `<polyline fill="none" stroke="var(--vio)" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.9" points="${line(following)}"></polyline><circle cx="${Math.round(xOf(following[following.length - 1]!.t))}" cy="${Math.round(yOf(following[following.length - 1]!.v))}" r="2.8" fill="none" stroke="var(--vio)" stroke-width="1.5"></circle>`
    : ''
  const currentLine = current.length > 1
    ? `<polyline fill="none" stroke="var(--cyan)" stroke-width="1.8" points="${line(current)}"></polyline><circle cx="${Math.round(xOf(current[current.length - 1]!.t))}" cy="${Math.round(yOf(current[current.length - 1]!.v))}" r="3.2" fill="var(--cyan)"></circle>`
    : ''
  const tLabels = `${mdOf(new Date(t0).toISOString())}`
  svg.innerHTML =
    `<defs><linearGradient gradientUnits="userSpaceOnUse" id="pcBand" x1="0" y1="125" x2="0" y2="20">` +
    `<stop offset="0" stop-color="#3dfff0" stop-opacity="0.02"></stop><stop offset="1" stop-color="#3dfff0" stop-opacity="0.26"></stop></linearGradient></defs>` +
    grid + labels + area + currentLine + followLine +
    `<text x="34" y="150">${tLabels}</text><text x="320" y="150" text-anchor="middle">${mdOf(new Date(Math.round((t0 + t1) / 2)).toISOString())}</text><text x="620" y="150" text-anchor="end">${mdOf(new Date(t1).toISOString())}</text>`
}

function applyPolicy(root: HTMLElement, result: PolicyResult): void {
  const tiles = root.querySelectorAll<HTMLElement>('#pricing .tiles > .tile')
  if (result.state === 'unavailable') {
    setTile(tiles[4] ?? null, '拿不到', '—')
    setTile(tiles[5] ?? null, '拿不到', '—')
    const expCard = cardByTitle(root, '利率数学期望')
    if (expCard) setText(expCard, '.pc-sub', '政策路径 · 拿不到')
    const pathCard = cardByTitle(root, '利率路径')
    if (pathCard) setText(pathCard, '.pc-sub', 'Polymarket · 拿不到')
    return
  }
  const reading = result.reading
  const probability = reading.probability
  const distribution = probability?.distribution
  const expected = distribution ? expectationBp(distribution) : undefined
  const expectedDelta = probability?.expectationChange24hBp
  if (expected !== undefined) {
    setTile(tiles[4] ?? null, `${expected.toFixed(1)}bp`, expectedDelta === undefined ? '—' : `${signed(expectedDelta, 1, 'bp')} 较上一日`, signClass(expectedDelta))
  } else {
    setTile(tiles[4] ?? null, '拿不到', '—')
  }
  if (probability !== undefined) {
    setTile(tiles[5] ?? null, `${OUTCOME_LABEL[probability.outcome] ?? probability.outcome} ${(probability.value * 100).toFixed(1)}%`,
      probability.changeInPp24h === undefined ? '—' : `${signed(probability.changeInPp24h, 1, 'pp')} 较上一日`, signClass(probability.changeInPp24h))
  } else {
    setTile(tiles[5] ?? null, '拿不到', '—')
  }

  const expCard = cardByTitle(root, '利率数学期望')
  if (expCard) {
    const asOf = probability?.asOf
    setText(expCard, '.pc-sub', `约 10 分钟 · 截至 ${hmOf(asOf)} · 政策路径 · 源状态：${STALENESS_LABEL[reading.staleness] ?? '不可用'}`)
    const big = expCard.querySelector('.pc-rate-head .pc-big')
    if (big) big.innerHTML = expected === undefined ? '—' : `${expected.toFixed(1)}<i>bp</i>`
    const change = expCard.querySelector('.pc-rate-head .pc-chg')
    if (change) {
      change.textContent = expectedDelta === undefined ? '—' : `${expectedDelta < 0 ? '↓' : expectedDelta > 0 ? '↑' : ''} ${signed(expectedDelta, 1, 'bp')}`
      change.className = `pc-chg${expectedDelta === undefined || expectedDelta === 0 ? '' : expectedDelta < 0 ? ' up' : ' down'}`
    }
    const cur = reading.meetingAt !== undefined ? `${mdOf(reading.meetingAt)} ${hmOf(reading.meetingAt)}` : reading.meetingDate
    const next = reading.followingMeeting
      ? (reading.followingMeeting.meetingAt !== undefined ? `${mdOf(reading.followingMeeting.meetingAt)} ${hmOf(reading.followingMeeting.meetingAt)}` : reading.followingMeeting.meetingDate)
      : undefined
    setText(expCard, '.pc-tag', next === undefined ? `本场会议 ${cur}` : `本场会议 ${cur} → 下一场会议 ${next}`)
    paintExpectationChart(expCard, reading)
    const legend = expCard.querySelector('.pc-legend')
    if (legend) {
      legend.innerHTML = `<span><i class="pc-line solid"></i>实线 = 本场会议 ${mdOf(reading.meetingAt ?? reading.meetingDate)}</span>` +
        (next === undefined ? '' : `<span><i class="pc-line dash"></i>虚线 = 下一场会议 ${next}</span>`) +
        '<span class="pc-muted">阴影 = 0bp 到本场隐含幅度的区间</span>'
    }
    const note = expCard.querySelector('.pc-note')
    if (note) note.textContent = `纵轴是市场按盘口推出来的本次会议与下一场会议隐含加息幅度（bp）；横轴日期；读数带观测时点；中间没有读数的地方留空、不连线。最新 ${expected === undefined ? '—' : `${expected.toFixed(1)}bp`}，较上一日 ${expectedDelta === undefined ? '—' : signed(expectedDelta, 1, 'bp')}。`
  }

  const pathCard = cardByTitle(root, '利率路径')
  if (pathCard) {
    setText(pathCard, '.pc-sub', `约 10 分钟 · 截至 ${hmOf(probability?.asOf)} · ${probability?.venue ?? 'Polymarket'} · 采样 ${hmOf(probability?.asOf)}`)
    const big = pathCard.querySelector('.pc-rate-head .pc-big')
    if (big) big.innerHTML = probability === undefined ? '—' : `${(probability.value * 100).toFixed(1)}<i>%</i>`
    setText(pathCard, '.pc-rate-head .pc-v', probability === undefined ? '—' : OUTCOME_LABEL[probability.outcome] ?? probability.outcome)
    const change = pathCard.querySelector('.pc-rate-head .pc-chg')
    if (change) {
      const delta = probability?.changeInPp24h
      change.textContent = delta === undefined ? '—' : signed(delta, 1, 'pp')
      change.className = `pc-chg${delta === undefined || delta === 0 ? '' : delta < 0 ? ' up' : ' down'}`
    }
    const dist = probability?.distribution
    const bar = pathCard.querySelector('.pc-bar')
    const legend = pathCard.querySelector('.pc-legend')
    if (dist !== undefined) {
      if (bar) bar.innerHTML = OUTCOME_ORDER.map((o) => `<i style="width:${(dist[o] * 100).toFixed(2)}%;background:${OUTCOME_COLOR[o] ?? 'var(--vio)'}"></i>`).join('')
      if (legend) {
        legend.innerHTML = OUTCOME_ORDER.map((o) => {
          const day = probability?.comparison?.day?.[o]
          const delta = day === undefined ? undefined : (dist[o] - day) * 100
          return `<span>${OUTCOME_LABEL[o] ?? o} <b>${(dist[o] * 100).toFixed(1)}%</b> <em>${delta === undefined ? '—' : signed(delta, 1, 'pp')}</em></span>`
        }).join('')
      }
    }
    const kvs = pathCard.querySelectorAll<HTMLElement>('.pc-kv')
    const setKv = (index: number, text: string): void => { const target = kvs[index]?.querySelector('span:last-child'); if (target) target.textContent = text }
    setKv(0, `${reading.meetingDate} · 还有 ${countdownText(reading.meetingAt)}`)
    setKv(1, reading.targetRange ? `${reading.targetRange.lowerPercent.toFixed(2)} – ${reading.targetRange.upperPercent.toFixed(2)}%` : '—')
    setKv(2, reading.sep?.medianCurrentYear !== undefined ? `${reading.sep.medianCurrentYear.toFixed(1)}% · ${mdOf(reading.sep.asOf)}` : '—')
    const vote = reading.lastDecision?.vote
    const decision = reading.lastDecision?.outcome === undefined ? undefined : OUTCOME_LABEL[reading.lastDecision.outcome] ?? reading.lastDecision.outcome
    setKv(3, decision === undefined ? '—' : `${decision}${vote === undefined ? '' : ` · ${vote.for}–${vote.against}`}`)
  }
}

function countdownText(meetingAt: string | undefined): string {
  const target = parseMs(meetingAt)
  if (target === undefined) return '—'
  const diff = target - Date.now()
  if (diff <= 0) return '已过'
  const totalSeconds = Math.floor(diff / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分`
}

function applyMarket(root: HTMLElement, snapshot: MarketSnapshot): void {
  const readings = snapshot.state === 'unavailable' ? [] : snapshot.readings
  const byId = (id: string) => readings.find((reading) => reading.seriesId === id)
  const dxy = byId('dxy-real') ?? byId('dxy-synthetic')
  const tiles = root.querySelectorAll<HTMLElement>('#pricing .tiles > .tile')
  if (dxy === undefined) {
    setTile(tiles[3] ?? null, '拿不到', '—')
  } else {
    const ret24 = dxy.returns['24h']
    const abs = ret24 === undefined ? undefined : dxy.level * ret24 / 100
    setTile(tiles[3] ?? null, dxy.level.toFixed(2),
      ret24 === undefined ? '—' : `${signed(abs ?? 0, 2)} (${signed(ret24, 2)}%)`, signClass(ret24))
    const tag = tiles[3]?.querySelector<HTMLElement>('i.tag')
    if (tag !== null && tag !== undefined) {
      const synth = dxy.synthetic === true || dxy.seriesId === 'dxy-synthetic'
      tag.textContent = synth ? '合成' : ''
      tag.hidden = !synth
    }
  }
  const dxyCard = cardByTitle(root, '美元指数')
  if (dxyCard) {
    const synth = dxy?.synthetic === true || dxy?.seriesId === 'dxy-synthetic'
    const badge = dxyCard.querySelector('.pc-synth')
    if (badge !== null) { badge.textContent = synth ? '合成' : ''; (badge as HTMLElement).hidden = !synth }
    if (dxy === undefined) {
      setText(dxyCard, '.pc-rate-head .pc-big', '拿不到')
      setText(dxyCard, '.pc-rate-head .pc-chg', '—')
      setText(dxyCard, '.pc-rate-head .pc-muted', '—')
      setText(dxyCard, '.pc-sub', '5 分钟快照 · 拿不到')
    } else {
      const ret24 = dxy.returns['24h']
      const abs = ret24 === undefined ? undefined : dxy.level * ret24 / 100
      setText(dxyCard, '.pc-rate-head .pc-big', dxy.level.toFixed(2))
      const chg = dxyCard.querySelector('.pc-rate-head .pc-chg')
      if (chg) { chg.textContent = abs === undefined ? '—' : signed(abs, 2); chg.className = `pc-chg ${ret24 === undefined ? '' : ret24 < 0 ? 'up' : 'down'}` }
      setText(dxyCard, '.pc-rate-head .pc-muted', ret24 === undefined ? '—' : `${signed(ret24, 2)}%`)
      setText(dxyCard, '.pc-sub', `5 分钟快照 · 截至 ${dateParts(dxy.atMs).hms}${synth ? ' · 合成（真实源停更）' : ''}`)
      const cells = dxyCard.querySelectorAll<HTMLElement>('.pc-chg-grid .pc-chg-cell')
      const windows: ReadonlyArray<readonly [string, number]> = [['15m', 0], ['1h', 1], ['24h', 2], ['7d', 3]]
      for (const [windowId, index] of windows) {
        const cell = cells[index]
        if (cell === undefined) continue
        const value = dxy.returns[windowId as keyof typeof dxy.returns]
        const b = cell.querySelector('b')
        if (b !== null) { b.textContent = value === undefined ? '—' : `${signed(value, 2)}%`; b.className = signClass(value) }
      }
      const chart = dxyCard.querySelector('svg.pc-chart')
      if (chart !== null) chart.innerHTML = '<text x="320" y="62" text-anchor="middle" class="grid">走势历史读口未接入</text>'
      setText(dxyCard, '.pc-note', synth
        ? '真实 DXY 源自 11-13 停更，当前显示合成指数并标「合成」；不得当官方美元指数，也不得标「真实」。黄金、离岸人民币与 DXY 同一快照口径。走势历史读口未接入。'
        : '黄金、离岸人民币与 DXY 同一快照口径。走势历史读口未接入。')
    }
  }
  const fxCard = cardByTitle(root, '黄金')
  if (fxCard) {
    const gold = byId('xau-usd')
    const cnh = byId('usd-cnh')
    const fx = fxCard.querySelectorAll<HTMLElement>('.pc-fx')
    const setFx = (el: HTMLElement | undefined, reading: typeof gold): void => {
      if (el === undefined) return
      const value = el.querySelector('.pc-fx-v')
      const change = el.querySelector('.pc-fx-c')
      if (value !== null) value.textContent = reading === undefined ? '拿不到' : reading.seriesId === 'xau-usd'
        ? reading.level.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : reading.level.toFixed(4)
      if (change !== null) {
        const r = reading?.returns['24h']
        change.textContent = r === undefined ? '— · 24 小时' : `${signed(r, 2)}% · 24 小时`
      }
    }
    setFx(fx[0], gold)
    setFx(fx[1], cnh)
    const at = gold?.atMs ?? cnh?.atMs
    setText(fxCard, '.pc-sub', at === undefined ? '宏观快照 · 24 小时 · 拿不到' : `宏观快照 · 24 小时 · 截至 ${dateParts(at).hms}`)
  }
}

/** 启动（只读）真实数据填充；返回清理函数。 */
export function startDragonWorkbenchLiveData(root: HTMLElement): () => void {
  const rates = createMacroRatesSnapshotClient()
  const market = createMacroMarketSnapshotClient()
  let disposed = false
  let latestRows: readonly UstRow[] = []
  let mode: CurveMode = 'norm'
  let win: CurveWin = '3m'

  const onClick = (event: Event): void => {
    const target = event.target as Element | null
    if (target === null || typeof target.closest !== 'function') return
    const modeButton = target.closest('[data-pc-curve-mode]')
    if (modeButton !== null) {
      mode = modeButton.getAttribute('data-pc-curve-mode') === 'yield' ? 'yield' : 'norm'
      root.querySelectorAll('[data-pc-curve-mode]').forEach((button) => button.classList.toggle('on', button === modeButton))
      if (latestRows.length > 0) paintUstCurve(root, latestRows, mode, win)
      return
    }
    const winButton = target.closest('[data-pc-curve-win]')
    if (winButton !== null) {
      const value = winButton.getAttribute('data-pc-curve-win')
      win = value === '1m' || value === '1y' ? value : '3m'
      root.querySelectorAll('[data-pc-curve-win]').forEach((button) => button.classList.toggle('on', button === winButton))
      if (latestRows.length > 0) paintUstCurve(root, latestRows, mode, win)
    }
  }
  root.addEventListener('click', onClick)

  const load = async (): Promise<void> => {
    const [ratesSnapshot, marketSnapshot, policy] = await Promise.all([
      rates.query(),
      market.query(),
      policyPathReadingClient.read(new Date().toISOString())
    ])
    if (disposed) return
    applyRates(root, ratesSnapshot)
    latestRows = ratesSnapshot.state === 'unavailable' ? [] : buildUstRows({ snapshot: ratesSnapshot })
    if (latestRows.length > 0) paintUstCurve(root, latestRows, mode, win)
    applyMarket(root, marketSnapshot)
    applyPolicy(root, policy)
  }
  void load()
  const timer = setInterval(() => { if (document.hidden !== true) void load() }, 60_000)
  return () => {
    disposed = true
    clearInterval(timer)
    root.removeEventListener('click', onClick)
  }
}
