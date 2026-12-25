import { useCallback, useEffect, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { DragonWorkbenchEmpty } from './DragonWorkbenchEmpty'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { EventTradeRecordRow, EventTradeRecordsView } from '../../contracts/eventTradeRecords'
import { eventTradeClient } from '../read/eventTradeClient'
import { actionLine, outcomeChipClass, outcomeLabel } from '../format/eventTradePresentation'
import type { DragonWorkbenchDetail } from './dragonWorkbenchStaticController'
import { eventTradeDetailBody } from './eventTradeDetailHtml'

type View = Readonly<{ state: 'loading' }> | EventTradeRecordsView

export type DragonWorkbenchRecordsLiveProps = Readonly<{
  openDetail: (detail: DragonWorkbenchDetail) => void
  countHost?: HTMLElement | null
}>

/** 纸面记录与复盘（真实读口）：只列已核对的行，计数来自同一份 records。 */
export function DragonWorkbenchRecordsLive({ openDetail, countHost }: DragonWorkbenchRecordsLiveProps): ReactElement {
  const formatTime = useShellTimeFormat()
  const [view, setView] = useState<View>({ state: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const next = await eventTradeClient.queryRecords()
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [reloadTick])

  useEffect(() => {
    if (countHost === null || countHost === undefined) return
    countHost.textContent = view.state === 'loading'
      ? '只列已了结 · …'
      : view.state === 'available'
        ? `只列已了结 · ${view.records.length} 条`
        : '只列已了结 · 读不到'
  }, [view, countHost])

  const open = useCallback(async (row: EventTradeRecordRow, trigger: HTMLElement | null): Promise<void> => {
    const detail = await eventTradeClient.queryDetail({ recordId: row.recordId, version: row.version })
    openDetail({ title: '复盘详情', bodyHtml: eventTradeDetailBody(detail), trigger })
  }, [openDetail])

  if (view.state === 'loading') return <LoadingState label="读取中" minHeight={120} />
  if (view.state === 'unavailable') {
    return (
      <p className="now-empty">
        拿不到纸面记录（{view.reason}）
        <button className="go" type="button" onClick={() => setReloadTick((value) => value + 1)}>再试一次</button>
      </p>
    )
  }
  const records: readonly EventTradeRecordRow[] = view.state === 'available' ? view.records : []
  const counts = view.state === 'available' ? view.counts : { hit: 0, miss: 0, stopped: 0, unreviewed: 0 }

  return (
    <>
      <div className="rc-sum">
        <div className="rs big"><span>已了结</span><b>{records.length}</b></div>
        <div className="rs"><span>命中</span><b className="c-bull">{counts.hit}</b></div>
        <div className="rs"><span>未命中</span><b className="c-bear">{counts.miss}</b></div>
        <div className="rs"><span>止损</span><b className="c-gold">{counts.stopped}</b></div>
        <div className="rs"><span>没核对成</span><b>{counts.unreviewed}</b></div>
        <div className="rs"><span>没做</span><b>—</b></div>
      </div>
      <div className="rc-scroll">
        {records.length === 0
          ? <DragonWorkbenchEmpty message="还没有已了结的纸面记录" />
          : (
            <table className="recs">
              <colgroup><col className="c-time" /><col className="c-ev" /><col className="c-act" /><col className="c-px" /><col className="c-pnl" /><col className="c-res" /><col className="c-go" /></colgroup>
              <thead><tr><th>平仓 / 到期</th><th>事件</th><th>动作 · 标的</th><th>开仓 → 平仓（同源价）</th><th>纸面盈亏</th><th>结果</th><th></th></tr></thead>
              <tbody>
                {records.map((row) => {
                  const trigger = (): void => { void open(row, null) }
                  const pnlClass = row.returnPercent === undefined ? '' : row.returnPercent >= 0 ? 'c-bull' : 'c-bear'
                  return (
                    <tr
                      key={`${row.recordId}:${row.version}`}
                      tabIndex={0}
                      onClick={trigger}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); trigger() }
                      }}
                    >
                      <td>{formatTime(row.closedAt)}</td>
                      <td>{row.eventName}</td>
                      <td className={row.action === 'buy' ? 'c-bull' : 'c-bear'}>{actionLine(row.action, row.instrument, row.instrument === 'btc' || row.instrument === 'eth' ? 'crypto-spot' : 'us-equity')}</td>
                      <td>{row.entryPrice} → {row.exitPrice ?? '—'}</td>
                      <td className={pnlClass}>{row.returnPercent === undefined ? '—' : `${row.returnPercent >= 0 ? '+' : ''}${row.returnPercent.toFixed(2)}%`}</td>
                      <td><span className={outcomeChipClass(row.outcome)}>{outcomeLabel(row.outcome)}</span></td>
                      <td className="go">查看 ↗</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
      </div>
      <div className="rc-foot"><span className="rc-note">{records.length < 20
        ? '复盘：样本不足 20 条，只显条数，不显示命中率与概率校准。'
        : '复盘：命中率与概率校准统计待接入。'}</span></div>
    </>
  )
}
