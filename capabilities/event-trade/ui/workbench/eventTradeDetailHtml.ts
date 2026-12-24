/**
 * 事件交易 · 判断/复盘详情正文（真实读模型 → 现有抽屉 CSS 结构）。
 * 外层遮罩 / 面板 / 标题 / 关闭仍由平台 `SideDrawer` 提供。
 */
import type { EventTradeDetailView } from '../../contracts/eventTradeRecords'
import {
  actionLine, actionVerb, allocationLabel, confidenceLabel, instrumentLabel, marketImpliedText, outcomeLabel,
  stopConditionLine
} from '../format/eventTradePresentation'

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function kv(label: string, value: string, cls = ''): string {
  return `<div class="dkv"><span>${escapeHtml(label)}</span><b class="${cls}">${escapeHtml(value)}</b></div>`
}

export function eventTradeDetailBody(view: EventTradeDetailView): string {
  if (view.state === 'unavailable') {
    if (view.reason === 'not-found') return '<section class="d-sec"><h3>找不到这条记录</h3><p class="d-basis">可能记录已被清理，或这个标识不存在。</p></section>'
    return `<section class="d-sec"><h3>读不到这条记录</h3><p class="d-basis">${escapeHtml(view.reason)}</p></section>`
  }
  const revision = view.revision
  const review = view.review
  const chip = view.phase === 'open' ? '未过期' : review === undefined ? '待核对' : outcomeLabel(review.outcome)
  const chipClass = view.phase === 'open' ? 'chip ok' : review === undefined ? 'chip' : outcomeLabel(review.outcome) === '命中' ? 'chip ok' : outcomeLabel(review.outcome) === '未命中' ? 'chip bad' : 'chip'
  const dirClass = revision.action === 'buy' ? 'c-bull' : 'c-bear'
  const parts: string[] = []
  parts.push(
    `<div class="d-hero"><div class="d-tags"><span class="tag cyan">辰龙 · ${view.phase === 'open' ? '纸面建议' : '纸面记录'}</span>` +
    `<span class="tag">${revision.eventSourceType === 'scheduled' ? '日程' : '突发'}</span>` +
    `<span class="${chipClass}" style="margin-left:auto">${escapeHtml(chip)}</span></div>` +
    `<div class="d-ev">${escapeHtml(revision.eventName)}</div>` +
    `<div class="d-act ${dirClass}">${escapeHtml(actionLine(revision.action, revision.instrument, revision.instrumentKind))}</div>` +
    `<div class="d-sub">到期 ${escapeHtml(revision.expiryDueAt)} · 发布 ${escapeHtml(revision.publishedAt)}</div></div>`
  )
  parts.push(
    `<div class="d-metrics three"><div><span>建议投入</span><b>${escapeHtml(allocationLabel(revision.allocation))} <small class="mini-note">相对你平时仓位</small></b></div>` +
    `<div><span>方向概率</span><b>${revision.directionProbability}%</b></div>` +
    `<div><span>置信度</span><b>${escapeHtml(confidenceLabel(revision.confidence))}</b></div></div>`
  )
  parts.push(
    `<section class="d-sec"><h3>标的与报价</h3>${kv('标的与市场', instrumentLabel(revision.instrument, revision.instrumentKind))}` +
    `${kv('同源价来源', `${revision.priceBasis.sourceId} · ${revision.priceBasis.venue} · ${revision.priceBasis.symbol}`)}</section>`
  )
  parts.push(
    `<section class="d-sec"><h3>概率与置信度</h3>${kv('方向概率', `${revision.directionProbability}%`)}` +
    `${kv('方向概率依据', revision.directionProbabilityBasis)}${kv('置信度', confidenceLabel(revision.confidence))}` +
    `${kv('置信度依据', revision.confidenceBasis)}${kv('市场隐含概率', marketImpliedText(revision.marketImplied))}</section>`
  )
  parts.push(
    `<section class="d-sec"><h3>价格</h3>${kv('开仓同源价', `${revision.entry.price} · ${revision.entry.at}`)}` +
    `${kv('开仓观测', `${revision.entry.observedAt} · ${revision.entry.resolution}`)}</section>`
  )
  parts.push(
    `<section class="d-sec"><h3>止损</h3>${revision.stop.map((condition) => `<div class="d-li"><i></i>${escapeHtml(stopConditionLine(condition, revision.instrumentKind))}</div>`).join('')}</section>`
  )
  parts.push(
    `<section class="d-sec"><h3>依据</h3><p class="d-basis">${escapeHtml(revision.basis)}</p><p class="d-basis">${escapeHtml(revision.why)}</p></section>`
  )
  if (view.phase === 'open') {
    parts.push('<section class="d-sec d-pending"><h3>核对</h3><b>还没到期，到期后核对</b></section>')
  } else if (review === undefined) {
    parts.push('<section class="d-sec d-pending"><h3>核对</h3><b>已到期，等待到期核对</b></section>')
  } else {
    parts.push(
      `<section class="d-sec"><h3>核对与复盘</h3>${kv('结果', outcomeLabel(review.outcome))}` +
      (review.exitPrice === undefined ? '' : kv('平仓同源价', `${review.exitPrice}${review.exitObservedAt === undefined ? '' : ` · ${review.exitObservedAt}`}`)) +
      (review.returnPercent === undefined ? '' : kv('纸面盈亏', `${review.returnPercent >= 0 ? '+' : ''}${review.returnPercent.toFixed(2)}%`, review.returnPercent >= 0 ? 'c-bull' : 'c-bear')) +
      (review.missingReason === undefined ? '' : kv('缺失原因', review.missingReason)) +
      (view.brier === undefined ? '' : kv('Brier', view.brier.toFixed(3))) +
      `</section>`
    )
  }
  parts.push(
    `<section class="d-sec"><h3>记录</h3>${kv('记录 id', revision.recordId)}${kv('版本', `v${revision.version}`)}` +
    `${kv('快照', `${revision.snapshot.id} · ${revision.snapshot.sha256.slice(0, 12)}`)}` +
    `${kv('发布 / 数据截止', `${revision.publishedAt} / ${revision.dataCutoff}`)}${kv('事件键', revision.eventKey)}` +
    (revision.matchedBranch === undefined ? '' : kv('命中分支', revision.matchedBranch)) +
    (revision.planWorkVersion === undefined ? '' : kv('预案版本', `v${revision.planWorkVersion}`)) +
    `</section>`
  )
  return parts.join('')
}

export { actionVerb }
