import { flowAccessibleName, type FlowAccessibleText } from './capitalFlowAccessibleName'
import { formatFlowUsd } from './capitalFlowFormat'
import { shortFlowDate, type FlowChartRow } from './capitalFlowRows'

type DailyTableText = FlowAccessibleText & {
  dailyFundsShort: string
  btc: string
  eth: string
  dailyCaption: string
  dailyUnits: string
  dateColumn: string
  /** 「盘中·未定稿」：今天那行不是结算值。 */
  liveMark: string
  /** 日期后面的短词（`11-28 盘中`）。 */
  liveShort: string
}

/**
 * The daily numbers, as a table. It is content, not a control: the trigger lives in the card's
 * title row and the dialog that shows this table is the platform `Modal`, so nothing here
 * positions, closes or focuses anything.
 *
 * Column heads stay short (日期 / 稳定币 / BTC / ETH) because the panel is narrow; the column
 * head is what names the series for a screen reader, so a cell does not repeat it. The head
 * carries the panel title and the unit/UTC line, and only the rows scroll — the head stays put.
 */
export function CapitalFlowDailyTable({ rows, text }: Readonly<{
  rows: readonly FlowChartRow[]
  text: DailyTableText
}>): React.ReactElement {
  return <div className="mi-capital-conditions__daily">
    <div className="mi-capital-conditions__daily-head">
      <span className="mi-capital-conditions__daily-units">{text.dailyUnits}</span>
    </div>
    {/* 用户 2026-11-26 把这两行口径说明整块删掉了（图上、表里一起）：列头已经说了是哪一条线。 */}
    {/* The visible head already says what this is; the caption stays for the table's own name. */}
    <div className="mi-capital-conditions__daily-scroll">
      <table className="mi-capital-conditions__daily-table" tabIndex={0}>
        <caption className="mi-capital-conditions__daily-caption">{`${text.dailyCaption} · ${text.dailyUnits}`}</caption>
        <thead>
          <tr>
            <th scope="col">{text.dateColumn}</th>
            <th scope="col">{text.dailyFundsShort}</th>
            <th scope="col">{text.btc}</th>
            <th scope="col">{text.eth}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.tradingDate}>
              <th scope="row" data-trading-date={row.tradingDate} data-flow-live={row.live ? 'true' : undefined}>
                {shortFlowDate(row.tradingDate)}
                {/* 图上有的，读屏那份也要有：日期写「11-28 盘中」，纯文字，不套药丸。 */}
                {row.live ? <span className="mi-capital-conditions__daily-live-mark" aria-label={text.liveMark}> {text.liveShort}</span> : null}
              </th>
              <DailyCell value={row.funds} text={text} />
              <DailyCell value={row.btc} text={text} />
              <DailyCell value={row.eth} text={text} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
}

function DailyCell({ value, text }: Readonly<{
  /** 这一天这一条线没有数据（例如只有稳定币、没有 ETF）：画横杠，不补 0。 */
  value?: number
  text: DailyTableText
}>): React.ReactElement {
  if (value === undefined) return <td data-flow-missing="true">—</td>
  const direction = value > 0 ? 'inflow' : value < 0 ? 'outflow' : 'zero'
  return <td aria-label={flowAccessibleName(text, value, direction)} data-flow-direction={direction}>
    {formatFlowUsd(value)}
  </td>
}
