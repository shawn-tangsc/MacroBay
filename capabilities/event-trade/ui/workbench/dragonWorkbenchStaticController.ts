/**
 * 辰龙工作台 · 静态版交互控制器（第一阶段：按桌面设计稿 1:1 摆出整页版式）。
 *
 * 只做静态版式与页面内交互：画布缩放、舞台粒子、Tab、手动轮播、折叠展开、静态抽屉、
 * 宏观曲线切换。示例内容全部来自 `dragonWorkbenchStaticDetails` 的设计稿占位数据，
 * 不进入任何接口/快照；接真实读口时逐块替换本控制器对应区块。
 */
import { DRAGON_STATIC_DETAILS } from './dragonWorkbenchStaticDetails'

type Loose = Record<string, any>

export type DragonWorkbenchStaticHandle = Readonly<{
  setActive: (active: boolean) => void
  destroy: () => void
}>

export function mountDragonWorkbenchStaticController(root: HTMLElement): DragonWorkbenchStaticHandle {
  const app = root.querySelector<HTMLElement>('#app')
  const drawerRoot = root.querySelector<HTMLElement>('#drawerRoot')
  let disposed = false
  let active = false
  let stageRaf: number | undefined
  let resizeObserver: ResizeObserver | undefined

  const q = <T extends Element = HTMLElement>(selector: string): T | null => root.querySelector<T>(selector)
  const qa = <T extends Element = HTMLElement>(selector: string): T[] => Array.from(root.querySelectorAll<T>(selector))

  function fit(): void {
    const W = root.clientWidth || window.innerWidth || 1080
    const H = root.clientHeight || window.innerHeight || 1895
    const land = W / H >= 1.25 && W >= 1100
    const sq = !land && W / H >= 0.8
    root.classList.toggle('is-land', land)
    root.classList.toggle('is-sq', sq)
    root.classList.toggle('is-port', !land && !sq)
    let dw = land ? 1728 : (sq ? 1440 : 1080)
    const dh = land ? 1080 : (sq ? 1420 : 1895)
    let s = Math.min(W / dw, H / dh)
    if (land) {
      s = H / dh
      if (W / s < 1728) { s = W / 1728; dw = 1728 }
      else { dw = W / s }
    }
    root.style.setProperty('--dw', `${dw}px`)
    root.style.setProperty('--dh', `${dh}px`)
    root.style.setProperty('--s', String(s))
    if (app) {
      app.style.left = `${Math.max(0, (W - dw * s) / 2)}px`
      app.style.top = `${Math.max(0, (H - dh * s) / 2)}px`
    }
  }

  const onResize = (): void => { fit() }
  window.addEventListener('resize', onResize)
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => { fit() })
    resizeObserver.observe(root)
  }
  fit()

  // 舞台粒子网（设计稿 app.js drawStageNet 原样）
  const stageCanvas = q<HTMLCanvasElement>('.stage-canvas')
  let drawStage: ((advance: boolean) => void) | undefined
  const drawContext = stageCanvas?.getContext?.('2d') ?? null
  if (stageCanvas && drawContext) {
    const ctx = drawContext
    const stageParent = stageCanvas.parentElement
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const nodes = Array.from({ length: 16 }, () => ({
      x: Math.random(), y: Math.random(),
      vx: (Math.random() - 0.5) * 0.0012, vy: (Math.random() - 0.5) * 0.0012
    }))
    const resize = (): void => {
      if (!stageParent) return
      const r = stageParent.getBoundingClientRect()
      stageCanvas.width = Math.floor(r.width * dpr)
      stageCanvas.height = Math.floor(r.height * dpr)
      stageCanvas.style.width = `${r.width}px`
      stageCanvas.style.height = `${r.height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const draw = (adv: boolean): void => {
      const w = stageCanvas.clientWidth, h = stageCanvas.clientHeight
      if (w <= 0 || h <= 0) return
      ctx.clearRect(0, 0, w, h)
      if (adv) {
        for (const n of nodes) {
          n.x += n.vx; n.y += n.vy
          if (n.x < 0 || n.x > 1) n.vx *= -1
          if (n.y < 0 || n.y > 1) n.vy *= -1
        }
      }
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i]!, b = nodes[j]!
          const d = Math.hypot((a.x - b.x) * w, (a.y - b.y) * h)
          if (d < 110) {
            ctx.strokeStyle = `rgba(120,140,255,${(0.16 * (1 - d / 110)).toFixed(4)})`
            ctx.beginPath(); ctx.moveTo(a.x * w, a.y * h); ctx.lineTo(b.x * w, b.y * h); ctx.stroke()
          }
        }
      }
      nodes.forEach((n, i) => {
        ctx.fillStyle = i % 4 === 0 ? 'rgba(61,255,240,.7)' : 'rgba(180,140,255,.55)'
        ctx.beginPath(); ctx.arc(n.x * w, n.y * h, 1.6, 0, Math.PI * 2); ctx.fill()
      })
    }
    const motionQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    const stageResizeObserver = typeof ResizeObserver !== 'undefined' && stageParent ? new ResizeObserver(() => { resize(); if (stageRaf === undefined) draw(false) }) : undefined
    if (stageResizeObserver && stageParent) stageResizeObserver.observe(stageParent)
    const previousResizeObserver = resizeObserver
    resizeObserver = {
      disconnect: () => { previousResizeObserver?.disconnect(); stageResizeObserver?.disconnect() }
    } as ResizeObserver
    drawStage = draw
    resize()
    if (motionQuery?.matches === true) draw(false)
  }

  function scheduleStage(): void {
    if (stageRaf !== undefined) return
    if (!active || disposed || !drawStage) return
    const motionQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    if (motionQuery?.matches === true) { drawStage(false); return }
    stageRaf = requestAnimationFrame(function tick(): void {
      if (disposed) { stageRaf = undefined; return }
      if (!active || document.hidden === true) { stageRaf = undefined; return }
      drawStage?.(true)
      stageRaf = requestAnimationFrame(tick)
    })
  }

  // 定价背景 · 期限曲线（设计稿 app.js paintPcCurve 原样）
  const pcView = { mode: 'norm', win: '3m' }
  const PC_ENDS = [22, 10, 2, -6, -14]
  const PC_LV = [4.40, 4.81, 4.82, 4.99, 5.38]
  const PC_WIG = [0, -6, 4, -3, 7, -5, 3, 6, -4, 2, 5]
  function paintPcCurve(): void {
    if (!q('#pcCurve0')) return
    const wf = pcView.win === '1m' ? 0.5 : pcView.win === '3m' ? 1 : 1.8
    for (let k = 0; k < 5; k += 1) {
      const el = q(`#pcCurve${k}`)
      if (!el) return
      const pts: string[] = []
      for (let i = 0; i < 11; i += 1) {
        const x = 44 + (628 - 44) * i / 10
        let y: number
        if (pcView.mode === 'norm') {
          y = 114 - (PC_ENDS[k]! * wf) * (i / 10) - PC_WIG[k]! * (i / 10) - (i % 2 ? 3 : -2) * (wf * 0.5) * (i / 10)
        } else {
          const v = PC_LV[k]! - (PC_ENDS[k]! / 100) * Math.min(wf, 1) * (1 - i / 10) + (PC_WIG[k]! / 3) * (i / 10)
          y = 158 - (v - 4.2) / 1.4 * 132
        }
        pts.push(`${Math.round(x)},${Math.round(y)}`)
      }
      el.setAttribute('points', pts.join(' '))
    }
    const ys = pcView.mode === 'norm' ? ['+40bp', '+20bp', '0bp', '−20bp'] : ['5.0%', '4.8%', '4.6%', '4.4%']
    ys.forEach((v, i) => { const t = q(`#pcCurveY${i}`); if (t) t.textContent = v })
    const starts: Record<string, string> = { '1m': '11-21', '3m': '09-21', '1y': '12-21-25' }
    const x0 = q('#pcCurveX0'); if (x0) x0.textContent = starts[pcView.win] ?? ''
    qa('[data-pc-curve-mode]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-pc-curve-mode') === pcView.mode))
    qa('[data-pc-curve-win]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-pc-curve-win') === pcView.win))
  }

  // 抽屉（设计稿 app.js render/closeDrawer 原样，静态示例数据）
  const svgCache: Record<string, string> = {}
  const D = DRAGON_STATIC_DETAILS.D as unknown as Loose
  const RX = DRAGON_STATIC_DETAILS.RX as unknown as Loose
  const RE = DRAGON_STATIC_DETAILS.RE as unknown as Loose
  const R = DRAGON_STATIC_DETAILS.R as unknown as Loose
  const EV = DRAGON_STATIC_DETAILS.EV as unknown as Loose
  const kv = (k: string, v: string, cls = ''): string => `<div class="dkv"><span>${k}</span><b class="${cls}">${v}</b></div>`
  function evidSection(note: string): string {
    const cards = ['rat', 'dog', 'tiger', 'goat'].map((k) => {
      const e = EV[k] as Loose
      return `<div class="d-evcard"><div class="d-evcard-h"><span class="av sm" style="color:${e.color}">${svgCache[k] ?? ''}</span><b>${e.title}</b><span>${e.sub}</span></div>` +
        (e.rows as Array<[string, string]>).map((r) => `<div class="dkv"><span>${r[0]}</span>${r[1]}</div>`).join('') + '</div>'
    }).join('')
    return `<section class="d-sec d-evid"><h3>证据</h3><p class="d-evid-note">${note}</p><div class="d-evgrid">${cards}</div></section>`
  }
  function renderDrawer(id: string | null): void {
    if (!drawerRoot || id === null) return
    let title = ''
    let body = ''
    if (D[id]) {
      const d = D[id] as Loose
      title = '判断详情'
      body =
        `<div class="d-hero"><div class="d-tags"><span class="tag cyan">辰龙 · 纸面建议</span>` +
        (d.tags as string[]).map((t) => `<span class="tag">${t}</span>`).join('') +
        `<span class="chip ok" style="margin-left:auto">未过期</span></div>` +
        `<div class="d-ev">${d.ev}</div><div class="d-act c-${d.dir}">${d.act}</div>` +
        `<div class="d-sub">${d.expiry}</div></div>` +
        `<div class="d-metrics"><div><span>建议投入</span><b>${d.invest} <small class="mini-note">相对你平时仓位</small></b></div>` +
        `<div><span>方向概率</span><b>${d.prob}</b></div><div><span>置信度</span><b>${d.conf}</b></div>` +
        `<div><span>纸面浮动盈亏</span><b class="c-bull">${d.pnl}</b></div></div>` +
        `<section class="d-sec"><h3>标的与报价</h3>${kv('标的与市场', d.market)}${kv('报价状态', d.quote)}</section>` +
        `<section class="d-sec"><h3>概率与置信度</h3>${kv('方向概率', d.prob)}${kv('方向概率依据', d.probBasis)}` +
        `${kv('置信度', d.conf)}${kv('置信度依据', d.confBasis)}` +
        `${kv('市场隐含概率', '本事件没有市场盘口（仅 FOMC 与四类宏观盘口有，单列）')}</section>` +
        `<section class="d-sec"><h3>价格</h3>${kv('开仓同源价', d.open)}${kv('现价', d.price)}${kv('纸面浮动盈亏', d.pnl, 'c-bull')}</section>` +
        `<section class="d-sec"><h3>止损</h3>${(d.stops as string[]).map((s) => `<div class="d-li"><i></i>${s}</div>`).join('')}</section>` +
        `<section class="d-sec"><h3>依据</h3><p class="d-basis">${d.basis}</p></section>` +
        evidSection('这条判断当时冻结的证据（示意）：跨资产相关性、资金与持仓、情绪与波动、资金流；每张卡各自截至时刻；正式实现取判断时冻结的那一份，不用页面当前读数。') +
        `<section class="d-sec d-pending"><h3>核对</h3><b>还没到期，到期后核对</b></section>`
    } else if (R[id]) {
      const row = R[id] as string[]
      title = '复盘详情'
      const pc = row[6]!.startsWith('+') ? 'c-bull' : (row[6]!.startsWith('−') || row[6]!.startsWith('-') ? 'c-bear' : '')
      const rx = RX[id] as Loose | undefined
      const re = RE[id] as Loose | undefined
      const extra = rx && re
        ? `<section class="d-sec"><h3>当时怎么建议</h3>` +
          `${kv('事件', row[1]!)}${kv('来源', re.src)}${kv('发布 / 结论 / 到期', re.pub)}` +
          `${kv('实际 / 共识 / 前值', re.facts)}${kv('意外', re.surprise)}` +
          `${kv('动作 · 建议投入', `${row[2]} · ${re.invest}`, `c-${row[3]}`)}` +
          `${kv('窗口', rx.window)}${kv('止损', re.stop)}${kv('依据与出处', re.basis)}` +
          `</section><section class="d-sec"><h3>标的与市场</h3>` +
          `${kv('标的 · 代码 / 品种', re.inst)}${kv('同源价来源', re.priceSrc)}${kv('报价状态', re.quoteState)}` +
          `</section><section class="d-sec"><h3>当时概率与事后结果</h3>` +
          `${kv('方向概率', rx.prob)}${kv('方向概率依据', re.probBasis)}` +
          `${kv('置信度', rx.conf)}${kv('置信度依据', re.confBasis)}` +
          `${kv('市场隐含概率', rx.mkt)}${kv('事后结果', row[7]!)}${kv('Brier', re.brier)}` +
          `</section><section class="d-sec"><h3>窗口走势</h3>` +
          `<svg viewBox="0 0 324 60" style="width:100%;height:60px" role="img" aria-label="窗口走势示意"><polyline fill="none" stroke="#7eb6ff" stroke-width="1.6" points="${rx.trend}"></polyline></svg>` +
          `<div class="d-note">示意：结论 → 到期同源价走势（设计示意，不是真实历史）。</div></section>` +
          `<section class="d-sec"><h3>复盘结论</h3>${kv('结果', row[7]!)}${kv('依据对错', rx.verdict)}` +
          `${kv('止损是否触发', re.stopHit)}${kv('不足与下次', rx.lesson)}</section>` +
          `<section class="d-sec"><h3>交易明细</h3>` +
          `${kv('开仓（同源价）', row[4]!)}${kv('止损', re.stop)}${kv('平仓（同源价）', row[5]!)}` +
          `${kv('纸面盈亏', row[6]!, pc)}${kv('核对方式', '到期同源价 · 不读账户')}` +
          `${kv('记录 id / 快照 / 版本', `${re.recId} · ${re.snap} · v1`)}` +
          `</section><section class="d-sec"><h3>经过</h3><p class="d-basis">${re.steps}</p></section>`
        : ''
      body =
        `<div class="d-hero"><div class="d-tags"><span class="tag cyan">辰龙 · 纸面记录</span>` +
        `<span class="chip ${row[8] ?? ''}" style="margin-left:auto">${row[7]}</span></div>` +
        `<div class="d-ev">${row[1]}</div><div class="d-act c-${row[3]}">${row[2]}</div>` +
        `<div class="d-sub">平仓 / 到期 ${row[0]}</div></div>` +
        `<div class="d-metrics three"><div><span>开仓（同源价）</span><b>${row[4]}</b></div>` +
        `<div><span>平仓（同源价）</span><b>${row[5]}</b></div>` +
        `<div><span>纸面盈亏</span><b class="${pc}">${row[6]}</b></div></div>` + extra +
        `<div class="d-note">纸面盈亏不乘投入档、不乘股数仓位；美股纸面做空不涉及真实借券，盘前 / 盘后跳空风险在复盘写。</div>` +
        evidSection('这条已了结记录当时冻结的证据（示意）：相关性、资金与持仓、情绪与波动、资金流；每张卡各自截至时刻；正式实现取当时冻结的那一份。')
    } else return
    drawerRoot.innerHTML =
      `<div class="scrim" data-close></div><aside class="drawer" role="dialog" aria-modal="true">` +
      `<div class="drawer-head"><span class="d-ico">▤</span><b>${title}</b>` +
      `<span class="tag gold">辰龙 · 事件驱动策略师</span>` +
      `<button class="d-close" type="button" data-close aria-label="关闭">×</button></div>` +
      `<div class="drawer-body">${body}</div></aside>`
    drawerRoot.hidden = false
  }
  function closeDrawer(): void {
    if (!drawerRoot) return
    drawerRoot.hidden = true
    drawerRoot.innerHTML = ''
  }

  // 轮播（手动切换，不自动播放）
  const scenSlides = qa<HTMLElement>('#scen .scen-slide')
  const scenTabs = qa<HTMLElement>('#scen .scen-tab')
  let scenAt = 0
  function showScen(index: number): void {
    if (scenSlides.length === 0) return
    scenAt = (index + scenSlides.length) % scenSlides.length
    scenSlides.forEach((s, k) => { s.hidden = k !== scenAt })
    scenTabs.forEach((t, k) => { t.classList.toggle('on', k === scenAt); t.setAttribute('aria-selected', String(k === scenAt)) })
    const idx = q('#scenIdx')
    if (idx) idx.textContent = `${scenAt + 1} / ${scenSlides.length}`
  }

  const onClick = (event: Event): void => {
    const target = event.target as Element | null
    if (!target || typeof target.closest !== 'function') return
    if (target.closest('[data-close]')) { closeDrawer(); return }
    const open = target.closest('[data-open]')
    if (open) { renderDrawer(open.getAttribute('data-open')); return }

    if (!target.closest('[data-info]')) qa('.rec-info-pop').forEach((p) => { p.hidden = true })
    const info = target.closest('[data-info]')
    if (info) {
      event.stopPropagation()
      const card = info.closest('.rec')
      const pop = card?.querySelector<HTMLElement>('.rec-info-pop')
      if (!card || !pop) return
      const key = info.getAttribute('data-info')
      qa('.rec-info-pop').forEach((p) => { if (p !== pop) p.hidden = true })
      if (!pop.hidden && pop.getAttribute('data-info') === key) { pop.hidden = true; return }
      const probEl = card.querySelector('.rec-metrics > div:nth-child(2) b')
      const prob = probEl ? probEl.textContent : ''
      pop.textContent = key === 'prob'
        ? `方向概率 ${prob}：模型对这次事件的判断，不是市场盘口；与置信度分开读。`
        : '置信度：模型对这次判断的把握；已有 2Y / 美元 / BTC 读数同向，缺事件前隐含波动与历史样本，所以不上调。'
      pop.setAttribute('data-info', key ?? '')
      pop.hidden = false
      return
    }
    const mb = target.closest('[data-pc-curve-mode]')
    if (mb) { pcView.mode = mb.getAttribute('data-pc-curve-mode') ?? 'norm'; paintPcCurve(); return }
    const wb = target.closest('[data-pc-curve-win]')
    if (wb) { pcView.win = wb.getAttribute('data-pc-curve-win') ?? '3m'; paintPcCurve(); return }
    const bm = target.closest('[data-branch-more]')
    if (bm) {
      const key = bm.getAttribute('data-branch-more')
      const extra = q(`[data-branch-extra="${key}"]`)
      if (extra) {
        extra.hidden = !extra.hidden
        bm.setAttribute('aria-expanded', String(!extra.hidden))
        bm.textContent = extra.hidden ? '还有 1 只 · 展开' : '收起'
      }
      return
    }
    const qm = target.closest('[data-q-cal-more]')
    if (qm) {
      const rows = qa('.q-cal-extra')
      if (rows.length) {
        const show = rows[0]!.hidden
        rows.forEach((r) => { r.hidden = !show })
        qm.setAttribute('aria-expanded', String(show))
        qm.textContent = show ? '收起' : '展开未来 7 天全部 4 条'
      }
      return
    }
    const qb = target.closest('[data-q-brk-more]')
    if (qb) {
      const rows = qa('.q-brk-extra')
      if (rows.length) {
        const show = rows[0]!.hidden
        rows.forEach((r) => { r.hidden = !show })
        qb.setAttribute('aria-expanded', String(show))
        qb.textContent = show ? '收起' : '展开最近 24 小时全部 4 条'
      }
      return
    }
    const rm = target.closest('[data-rec-more]')
    if (rm) {
      const rows = qa('.rec-extra')
      if (rows.length) {
        const show = rows[0]!.hidden
        rows.forEach((r) => { r.hidden = !show })
        rm.setAttribute('aria-expanded', String(show))
        rm.textContent = show ? '收起' : '展开全部 7 条'
      }
      return
    }
    const tab = target.closest('[data-tab]')
    if (tab) {
      const name = tab.getAttribute('data-tab')
      const n = q('#now'); const r = q('#records')
      if (n) n.hidden = name === 'records'
      if (r) r.hidden = name !== 'records'
      qa('[data-tab]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-tab') === name))
      return
    }
    if (target.closest('[data-scen-prev]')) { showScen(scenAt - 1); return }
    if (target.closest('[data-scen-next]')) { showScen(scenAt + 1); return }
    const to = target.closest('[data-scen-to]')
    if (to) { showScen(Number(to.getAttribute('data-scen-to')) || 0); return }
    if (target.closest('[data-pricing-close]')) return
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') closeDrawer()
  }
  root.addEventListener('click', onClick)
  window.addEventListener('keydown', onKeyDown)
  showScen(0)
  paintPcCurve()

  return Object.freeze({
    setActive(next: boolean): void {
      active = next
      root.classList.toggle('is-paused', !next)
      if (next) scheduleStage()
      else if (stageRaf !== undefined) { cancelAnimationFrame(stageRaf); stageRaf = undefined }
    },
    destroy(): void {
      disposed = true
      if (stageRaf !== undefined) cancelAnimationFrame(stageRaf)
      stageRaf = undefined
      root.removeEventListener('click', onClick)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
      resizeObserver?.disconnect()
      closeDrawer()
    }
  })
}
