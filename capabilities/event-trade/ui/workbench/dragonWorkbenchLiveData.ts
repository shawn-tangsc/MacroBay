/**
 * 辰龙工作台 · 页面静态壳读口：定价背景 6 格与 DXY / 黄金 / 离岸人民币两张卡的数字。
 *
 * 国债收益率表与期限曲线、利率数学期望、利率路径已改为直接复用现成的组件
 * （`DragonWorkbenchMacroLive`，读口与图表实现都在 macro-research 原有组件里），本模块不再重画。
 * 读不到时在对应字段写「拿不到 / —」，不回退到设计稿示例数字。
 */
import { expectationBp } from '@capabilities/macro-research/browser'
import {
  buildUstRows,
  createMacroRatesSnapshotClient,
  policyPathReadingClient,
  type UstRow,
  type UstRowId
} from '@capabilities/macro-research/ui'
import { createMacroMarketSnapshotClient } from '@capabilities/market-watch/ui'
import { eventTradeClient } from '../read/eventTradeClient'

type RatesSnapshot = Awaited<ReturnType<ReturnType<typeof createMacroRatesSnapshotClient>['query']>>
type MarketSnapshot = Awaited<ReturnType<ReturnType<typeof createMacroMarketSnapshotClient>['query']>>
type PolicyResult = Awaited<ReturnType<typeof policyPathReadingClient.read>>

const OUTCOME_LABEL: Readonly<Record<string, string>> = {
  'no-change': '维持',
  'hike-25': '加息 25bp',
  'hike-50-plus': '加息 50bp 或更多',
  'cut-25': '降息 25bp',
  'cut-50-plus': '降息 50bp 或更多'
}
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
}

function applyPolicy(root: HTMLElement, result: PolicyResult): void {
  const tiles = root.querySelectorAll<HTMLElement>('#pricing .tiles > .tile')
  if (result.state === 'unavailable') {
    setTile(tiles[4] ?? null, '拿不到', '—')
    setTile(tiles[5] ?? null, '拿不到', '—')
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
}

function drawDxyChart(svg: SVGSVGElement, points: readonly Readonly<{ at: string; value: number }>[]): void {
  if (points.length < 2) {
    svg.innerHTML = '<text x="320" y="62" text-anchor="middle" class="grid">走势点不足</text>'
    return
  }
  const values = points.map((point) => point.value)
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (lo === hi) { lo -= 0.5; hi += 0.5 }
  const pad = (hi - lo) * 0.08
  lo -= pad; hi += pad
  const X0 = 12; const X1 = 628; const Y0 = 16; const Y1 = 96
  const xOf = (index: number): number => X0 + (X1 - X0) * index / (points.length - 1)
  const yOf = (value: number): number => Y1 - (value - lo) / (hi - lo) * (Y1 - Y0)
  const polyline = points.map((point, index) => `${Math.round(xOf(index))},${Math.round(yOf(point.value))}`).join(' ')
  const day = (iso: string): string => iso.slice(5, 10)
  const first = points[0]!
  const middle = points[Math.floor((points.length - 1) / 2)]!
  const later = points[Math.floor((points.length - 1) * 0.75)]!
  const last = points[points.length - 1]!
  svg.innerHTML =
    '<line class="axis" x1="12" x2="628" y1="96" y2="96"></line>' +
    `<polyline fill="none" points="${polyline}" stroke="var(--blue)" stroke-width="1.7"></polyline>` +
    `<text x="12" y="114">${day(first.at)}</text>` +
    `<text x="220" y="114">${day(middle.at)}</text>` +
    `<text x="430" y="114">${day(later.at)}</text>` +
    `<text text-anchor="end" x="628" y="114">${day(last.at)}</text>`
}

async function applyMarket(root: HTMLElement, snapshot: MarketSnapshot): Promise<void> {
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
      const history = await eventTradeClient.queryDxyHistory({ days: 7 })
      const chart = dxyCard.querySelector<SVGSVGElement>('svg.pc-chart')
      if (chart !== null) {
        if (history.state === 'available') drawDxyChart(chart, history.points)
        else chart.innerHTML = `<text x="320" y="62" text-anchor="middle" class="grid">${history.state === 'empty' ? '走势历史暂无数据点' : `走势历史拿不到（${history.reason}）`}</text>`
      }
      const historyNote = history.state === 'available'
        ? '走势为近 7 天历史点。'
        : history.state === 'empty'
          ? '走势历史暂无数据点。'
          : `走势历史拿不到（${history.reason}）。`
      setText(dxyCard, '.pc-note', (synth
        ? '真实 DXY 源自 11-13 停更，当前显示合成指数并标「合成」；不得当官方美元指数，也不得标「真实」。黄金、离岸人民币与 DXY 同一快照口径。'
        : '黄金、离岸人民币与 DXY 同一快照口径。') + historyNote)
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

  const load = async (): Promise<void> => {
    const [ratesSnapshot, marketSnapshot, policy] = await Promise.all([
      rates.query(),
      market.query(),
      policyPathReadingClient.read(new Date().toISOString())
    ])
    if (disposed) return
    applyRates(root, ratesSnapshot)
    await applyMarket(root, marketSnapshot)
    applyPolicy(root, policy)
  }
  void load()
  const timer = setInterval(() => { if (document.hidden !== true) void load() }, 60_000)
  return () => {
    disposed = true
    clearInterval(timer)
  }
}
