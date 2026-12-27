import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { capabilitySurfacesPortFromRegistry } from '@platform/agent-hall/contracts/capabilitySurfaces'
import {
  hallSurfaceEntryOf,
  registerHallSurfacesPort,
  resetHallSurfacesPortForTests
} from '@platform/agent-hall/contracts/surfaces'

import { weMediaCapabilityManifest } from '../../capability.manifest'
import { newsroomText, newsroomTextKeys } from '../../i18n/newsroomText'
import { NEWSROOM_STEPS, newsroomKey, showGroupName, shortId } from './newsroomModel'

/**
 * S1 真实态守卫：
 * 1. 演示/静态占位字样清零；静态快照文件已退出；
 * 2. 无 3.6s 步进与演示循环（无 setInterval）；无静态候选数组兜底；
 * 3. 六工位头像为 23:54 版内联蛇形 SVG（currentColor、aria-hidden、mask id 唯一、76% 尺寸），字徽 keys 已删；
 * 4. 中英两套键集相等、文案无空句、英文无中文；
 * 5. 断点/减少动效/Surface 入口保持。
 */
const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const NEWSROOM_DIR = join(REPO_ROOT, 'capabilities/we-media/ui/newsroom')
const COPY_TABLE = join(REPO_ROOT, 'capabilities/we-media/i18n/newsroomText.ts')

const BANNED = [
  '设计演示',
  '全员在忙',
  '班组在动',
  '当前忙碌动画所据帖',
  '非逐步回放',
  '非库内记录',
  '池内继续积累',
  '导出里没有',
  '池子说明',
  '本条文字取自已发',
  '库内 writer 字段均为空',
  '备素材中',
  '整理素材中',
  '写快讯中',
  '盯盘口中',
  '写深评中',
  '演示数据',
  'Sample data',
  '示例 · 入库'
]

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|css)$/.test(entry) && !entry.includes('.test.')) out.push(full)
  }
  return out
}

function flattenKeys(node: unknown, prefix = ''): string[] {
  if (typeof node === 'string') return [prefix]
  if (node === null || typeof node !== 'object') return []
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    flattenKeys(value, prefix === '' ? key : `${prefix}.${key}`))
}

function flattenValues(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (node === null || typeof node !== 'object') return []
  return Object.values(node as Record<string, unknown>).flatMap(flattenValues)
}

function OpenKeysOf(language: 'zh-CN' | 'en-US'): string[] {
  return Object.keys(newsroomText[language].pool).sort()
}

describe('巳蛇 · 新闻编辑部：S1 真实态守卫', () => {
  it('静态/演示字样在界面源码与文案表里清零（含注释）', () => {
    const files = [...walk(NEWSROOM_DIR), COPY_TABLE]
    const hits: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const word of BANNED) {
        if (source.includes(word)) hits.push(`${file.replace(`${REPO_ROOT}/`, '')}: ${word}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('静态快照已退出，且无 3.6s 步进/演示循环/顶栏时钟定时器（无 setInterval；setTimeout 只许读口合并窗口一处）', () => {
    expect(existsSync(join(NEWSROOM_DIR, 'newsroomStaticData.ts'))).toBe(false)
    const files = walk(NEWSROOM_DIR)
    const intervalHits = files
      .filter((file) => readFileSync(file, 'utf8').includes('setInterval'))
      .map((file) => file.replace(`${REPO_ROOT}/`, ''))
    expect(intervalHits).toEqual([])
    const hits: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const token of ['3600', 'STEP_INTERVAL_MS', 'NEWSROOM_DESK_INTERVAL_MS', 'NEWSROOM_DESK_SPEED_MS', 'newsroomStaticSnapshot', 'newsroomStaticData']) {
        if (source.includes(token)) hits.push(`${file.replace(`${REPO_ROOT}/`, '')}: ${token}`)
      }
    }
    expect(hits).toEqual([])
    // 实时刷新只允许读口里的一处短 setTimeout 合并窗口（殿事件/焦点触发；不是演示循环或轮询）。
    const timeoutFiles = files
      .filter((file) => readFileSync(file, 'utf8').includes('setTimeout'))
      .map((file) => file.replace(`${REPO_ROOT}/`, ''))
    expect(timeoutFiles).toEqual(['capabilities/we-media/ui/newsroom/useNewsroomReads.ts'])
    const readerSource = readFileSync(join(NEWSROOM_DIR, 'useNewsroomReads.ts'), 'utf8')
    expect(readerSource.match(/setTimeout\(/gu)).toHaveLength(1)
    expect(readerSource).toContain('NEWSROOM_REFRESH_DEBOUNCE_MS')
  })

  it('班组头像用 23:54 版蛇形 SVG：currentColor、aria-hidden、mask id 唯一、76% 尺寸；字徽 keys 已删', () => {
    const avatar = readFileSync(join(NEWSROOM_DIR, 'CrewAvatar.tsx'), 'utf8')
    expect(avatar).toContain('viewBox="0 0 100 100"')
    expect(avatar).toContain('fill="currentColor"')
    expect(avatar).toContain('aria-hidden="true"')
    expect(avatar).toContain('focusable="false"')
    expect(avatar).toContain('const maskId = `eyeMask-snake-${props.memberId}`')
    expect(avatar).toContain('mask={`url(#${maskId})`}')
    expect(avatar).toContain('maskUnits="userSpaceOnUse"')
    const station = readFileSync(join(NEWSROOM_DIR, 'CrewStation.tsx'), 'utf8')
    expect(station).toContain('<CrewAvatar memberId={member.id} />')
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.ws .glyph .zodiac-svg{display:block;width:76%;height:76%;overflow:visible}')
    const crewKeys = Object.keys(newsroomText['zh-CN'].crew)
    expect(crewKeys).not.toContain('glyph')
    expect(crewKeys).not.toContain('desk')
    expect(crewKeys).not.toContain('chain')
  })

  it('派生规则：群名只隐藏申猴自己的群（按前缀）、短 id 规则固定、8 棒固定', () => {
    expect(NEWSROOM_STEPS).toHaveLength(8)
    expect(NEWSROOM_STEPS.map((step) => step.key)).toEqual([
      'initial', 'material', 'candidates', 'pickView', 'kickoff', 'outline', 'body', 'finalReview'
    ])
    expect(NEWSROOM_STEPS.map((step) => step.key)).not.toContain('reviewCard')
    expect(NEWSROOM_STEPS.map((step) => step.key)).not.toContain('reviewBody')
    expect(NEWSROOM_STEPS.map((step) => step.key)).not.toContain('reviewTitle')
    expect(newsroomText['zh-CN'].brand.sub).toBe('观潮 / MacroBay · 发帖线')
    expect(newsroomText['en-US'].brand.sub).toBe('MacroBay · post pipeline')
    expect(newsroomText['zh-CN'].crew.chainSuffix).toBe(' · 本单 {n} 棒')
    expect(newsroomText['en-US'].crew.chainSuffix).toBe(' · this order · {n} steps')
    expect(JSON.stringify(newsroomText['zh-CN'])).not.toContain('一单 8 棒')
    expect(JSON.stringify(newsroomText['en-US'])).not.toContain('8-step post pipeline')
    expect(JSON.stringify(newsroomText['zh-CN'])).not.toContain('11 棒')
    expect(JSON.stringify(newsroomText['en-US'])).not.toContain('11 steps')
    expect(JSON.stringify(newsroomText['zh-CN'])).not.toContain('9 棒')
    expect(JSON.stringify(newsroomText['en-US'])).not.toContain('9 steps')
    expect(showGroupName('发稿·申猴重点舆情 13:57')).toBe(false)
    expect(showGroupName('发稿·13:44')).toBe(true)
    expect(showGroupName(null)).toBe(false)
    expect(showGroupName('')).toBe(false)
    expect(shortId('post-hbm-share-20261213')).toBe('post-hbm-share-20261213')
    expect(shortId('123456789012345678901234567890')).toBe('12345678901234…34567890')
  })

  it('CSS 断点用本屏容器查询、高度用 cqh，减少动效/后台暂停真正停动，头像尺寸新规则存在', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('container-type:size')
    expect(css).toContain('container-name:newsroom')
    expect(css).toContain('@container newsroom (max-width: 1240px)')
    expect(css).toContain('@container newsroom (max-height: 940px)')
    expect(css).not.toContain('100vh')
    expect(css).not.toContain('vh)')
    expect(css).toContain('prefers-reduced-motion')
    expect(css).toContain('animation: none !important')
    expect(css).toContain('transition: none !important')
    expect(css).toContain("data-paused='true'")
    expect(css).toContain('animation-play-state: paused !important')
    expect(css).toContain('height:318px')
    expect(css).toContain('min-height:760px')
    expect(css).toContain('.we-newsroom-body')
    expect(css).toContain('.we-nr-top')
    expect(css).toContain('.side-drawer__header:has(> .we-nr-top)')
    // 状态性动画只在真实运行/忙态（数据属性/类）下跑，不再常驻。
    expect(css).toContain(".we-newsroom-body[data-run-state='running'] .editor-status .dot")
    expect(css).not.toContain('.ws .meter')
  })

  it('成稿与已发列表：标题长串能在格内折行（.ttl 规则带 overflow-wrap:anywhere，窄档不压发送按钮）', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toMatch(/\.we-newsroom \.news-item \.ttl\{[^}]*overflow-wrap:anywhere/u)
  })

  it('用户 11:27 状态真实、动画默认常驻：工位动画不按忙态/运行态门控，on-chain 只给真实 owner', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .ws .st i{animation:nr-pulse .9s infinite}')
    expect(css).not.toContain('.we-newsroom .ws.is-busy .st i{animation:')
    expect(css).toContain('.we-newsroom .crew-live i{animation:nr-pulse 1.1s infinite}')
    expect(css).not.toContain(".we-newsroom-body[data-run-state='running'] .ws.is-busy .st i")
    expect(css).not.toContain(".we-newsroom-body[data-run-state='running'] .crew-live i")
    expect(css).toContain('.we-newsroom .ws .glyph{animation:nr-badgePulse 2.4s ease-in-out infinite}')
    expect(css).not.toContain('.we-newsroom .ws.is-busy .glyph{animation:')
    expect(css).toContain('.we-newsroom .ws .glyph::after{animation:nr-spin 9s linear infinite}')
    expect(css).not.toContain('.we-newsroom .ws.is-busy .glyph::after{animation:')
    expect(css).toContain('.we-newsroom .ws.on-chain{border-color:')
    const crew = readFileSync(join(NEWSROOM_DIR, 'CrewBoard.tsx'), 'utf8')
    expect(crew).toContain("crew.liveBusy")
    expect(crew).toContain('crew.liveIdle')
    expect(crew).toContain('crew.liveUnavailable')
    expect(crew).toContain('crew.statusBusy')
    expect(crew).toContain('crew.statusIdle')
    expect(crew).toContain('LoadingSpinner')
    expect(crew).toContain("owner === 'cang' || owner === 'mo'")
    expect(crew).toContain('showChainSuffix')
    expect(crew).toContain('onChain')
  })

  it('§8ee3fcb 左舞台环境动效常驻（页面活跃/reduced-motion 门控），巳蛇棒轻呼吸只在 running+巳蛇棒', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    // 用户 2026-12-25 10:55 最新口径：立绘/三环/扫光/光束/粒子网按设计稿常驻播放（不再要求 running）。
    for (const selector of ['.scene .hero', '.holo .r1', '.holo .r2', '.holo .r3', '.holo .sweep']) {
      expect(css).toMatch(new RegExp(`\\.we-newsroom ${selector.replace('.', '\\.')}\\{[^}]*animation:`, 'u'))
      expect(css).not.toContain(`.we-newsroom[data-run-state='running'] ${selector}{animation:`)
    }
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain("data-paused='true'")
    // 巳蛇自己的棒轻呼吸：running + snake owner 时编辑状态行与交接卡 2.4s ease-in-out，不改位移。
    expect(css).toContain(".we-newsroom-body[data-run-state='running'] .editor-status.is-snake-running")
    expect(css).toContain("@keyframes nr-snakeBreathe")
    expect(css).toContain(".handoff .card.who-si::after")
    expect(css).not.toMatch(/@keyframes nr-snakeBreathe\{[^}]*translate/u)
    const stage = readFileSync(join(NEWSROOM_DIR, 'StagePanel.tsx'), 'utf8')
    expect(stage).toContain('<StageCanvas reducedMotion={reducedMotion} paused={paused} />')
    expect(stage).toContain("step?.who === 'snake'")
    expect(stage).toContain('is-snake-running')
    const canvas = readFileSync(join(NEWSROOM_DIR, 'StageCanvas.tsx'), 'utf8')
    expect(canvas).toContain('const still = reducedMotion || paused')
    expect(canvas).not.toContain('!running')
  })

  it('文案表两语键集相等、无空句、英文无中文；七态标签 drafting 不再透出 writing', () => {
    const zhKeys = [...newsroomTextKeys('zh-CN')].sort()
    const enKeys = [...newsroomTextKeys('en-US')].sort()
    expect(enKeys).toEqual(zhKeys)
    expect(flattenKeys(newsroomText['zh-CN']).sort()).toEqual(flattenKeys(newsroomText['en-US']).sort())
    expect(flattenValues(newsroomText['zh-CN']).every((value) => value.trim() !== '')).toBe(true)
    expect(flattenValues(newsroomText['en-US']).every((value) => value.trim() !== '')).toBe(true)
    expect(flattenValues(newsroomText['en-US']).some((value) => /[\u4e00-\u9fff]/u.test(value))).toBe(false)
    expect(newsroomText['zh-CN'].writing.kind).toBe('drafting')
    expect(newsroomText['zh-CN'].writing.empty).toBe('当前没有 drafting 单')
    expect(newsroomText['zh-CN'].detail.kickerWriting).toBe('在编订单 · drafting')
    expect(newsroomText['zh-CN'].detail.chipWriting).toBe('drafting')
    expect(newsroomText['zh-CN'].pill.idle).toBe('IDLE · 班组待命')
    // 用户 02:08：候选池示例全部退出，只保留真实读数与真实空态文案。
    for (const key of ['demoBadge', 'demoNote', 'demoEmptyLabel', 'demoMeta']) {
      expect(key in newsroomText['zh-CN'].pool).toBe(false)
      expect(key in newsroomText['en-US'].pool).toBe(false)
    }
    expect(newsroomText['zh-CN'].pool.materialEmpty).toContain('还没有候选素材')
    expect(newsroomText['zh-CN'].pool.viewEmpty).toContain('还没有候选观点')
    expect(newsroomText['en-US'].pool.materialEmpty).toBe("No candidate material yet: items that pass Snake's first read will appear here")
    expect(newsroomText['en-US'].pool.viewEmpty).toBe("No candidate angles yet: items that pass Snake's first read will appear here")
    expect(newsroomText['en-US'].pool.materialEmpty).not.toContain('\u2019')
    expect(Object.keys(newsroomText['zh-CN'].pool)).toContain('meta')
    expect(Object.keys(newsroomText['zh-CN'].pool)).toContain('intake')
    expect('notConnected' in newsroomText['zh-CN'].pool).toBe(false)
    expect(OpenKeysOf('zh-CN')).toEqual(OpenKeysOf('en-US'))
  })

  it('候选示例已全部移除：示例文件/示例详情不存在，候选池只走真实读口与空态，读不到仍是错误+重试', () => {
    expect(existsSync(join(NEWSROOM_DIR, 'newsroomDemoCandidates.ts'))).toBe(false)
    expect(existsSync(join(NEWSROOM_DIR, 'CandidateDetailBody.tsx'))).toBe(false)
    const source = readFileSync(join(NEWSROOM_DIR, 'CandidatePools.tsx'), 'utf8')
    expect(source).not.toContain('NEWSROOM_DEMO_CANDIDATES')
    expect(source).not.toContain('demoBadge')
    expect(source).not.toContain('DemoCards')
    expect(source).toContain('state="empty"')
    expect(source).toContain("'pages.weMedia.newsroom.pool.materialEmpty'")
    expect(source).toContain("'pages.weMedia.newsroom.pool.viewEmpty'")
    expect(source).toContain('state="error"')
    const model = readFileSync(join(NEWSROOM_DIR, 'newsroomModel.ts'), 'utf8')
    expect(model).not.toContain("state: 'sample'")
    expect(model).not.toContain('sampleReason')
    const hook = readFileSync(join(NEWSROOM_DIR, 'useNewsroomReads.ts'), 'utf8')
    expect(hook).not.toContain("'sample'")
    expect(hook).not.toContain('onSelectCandidate')
  })

  it('D5：字数只由服务侧给（契约必带 bodyChars，界面不算）；D6 按 PRD v7 不补静止点', () => {
    const contract = readFileSync(join(REPO_ROOT, 'capabilities/we-media/contracts/publishBoard.ts'), 'utf8')
    expect(contract).toContain('bodyChars: number')
    expect(contract).not.toContain('bodyChars?: number')
    const model = readFileSync(join(NEWSROOM_DIR, 'newsroomModel.ts'), 'utf8')
    expect(model).toContain('bodyChars: post.bodyChars')
    expect(model).not.toContain('[...bodyText].length')
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).not.toContain('.we-newsroom .pill.state::before')
  })

  it('§A82 候选池顺序只由读口决定：界面不写第二套比较器/不排序；读口与按钮共用一份比较器', () => {
    const pools = readFileSync(join(NEWSROOM_DIR, 'CandidatePools.tsx'), 'utf8')
    expect(pools).not.toContain('.sort(')
    expect(pools).not.toContain('localeCompare')
    const read = readFileSync(join(REPO_ROOT, 'capabilities/we-media/store/candidateRead.ts'), 'utf8')
    expect(read).toContain('compareBoardCandidates(')
    expect(read).not.toContain('order by entered_at desc')
    const auto = readFileSync(join(REPO_ROOT, 'capabilities/we-media/store/candidateAutoPick.ts'), 'utf8')
    expect(auto).toContain('compareScoredCandidates(')
    expect(auto).not.toContain('order by score_total desc')
    const order = readFileSync(join(REPO_ROOT, 'capabilities/we-media/store/candidateOrder.ts'), 'utf8')
    expect(order).toContain('export function compareScoredCandidates(')
    expect(order).toContain('export function compareBoardCandidates(')
    expect(order).toContain('isScoreFresh(')
  })

  it('新建的可见文案键都在本屏命名空间下（不写产品之外的零散文案）', () => {
    expect(newsroomKey('brand.title')).toBe('pages.weMedia.newsroom.brand.title')
  })

  it('帖子详情不含步骤流程（用户 04:13）：StepRail/流程块/flow.title 已清理，舞台 currentStep 仍保留', () => {
    expect(existsSync(join(NEWSROOM_DIR, 'StepRail.tsx'))).toBe(false)
    const panel = readFileSync(join(NEWSROOM_DIR, 'PostDetailPanel.tsx'), 'utf8')
    expect(panel).not.toContain('StepRail')
    expect(panel).not.toContain('flow.title')
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).not.toContain('.we-newsroom .flow')
    expect(newsroomText['zh-CN'].flow).toEqual({ sid: '【{step}】' })
    expect(newsroomText['en-US'].flow).toEqual({ sid: '[{step}]' })
    // 左舞台的当前棒键仍在（只是详情不列流程）。
    expect(newsroomKey('flow.sid')).toBe('pages.weMedia.newsroom.flow.sid')
  })

  it('顶栏不含时钟（用户 04:14）：无 time.clock、无 now 定时器；其它时刻显示辅助保留', () => {
    const topbar = readFileSync(join(NEWSROOM_DIR, 'NewsroomTopBar.tsx'), 'utf8')
    expect(topbar).not.toContain('time.clock')
    expect(topbar).not.toContain('setInterval')
    expect(topbar).not.toContain('useState')
    const time = readFileSync(join(NEWSROOM_DIR, 'newsroomTime.ts'), 'utf8')
    expect(time).not.toContain('clock:')
    expect(time).not.toContain('formatShellTimeZoneLabel')
    expect(time).toContain('instant:')
    expect(time).toContain('timeOfDay:')
  })

  it('来源状态 sourceState 只推导一处，详情用 sourceTextOf，不再只看 sourceLabel', () => {
    const contract = readFileSync(join(REPO_ROOT, 'capabilities/we-media/contracts/candidate.ts'), 'utf8')
    expect(contract).toContain("sourceState: 'ok' | 'absent' | 'unavailable'")
    const read = readFileSync(join(REPO_ROOT, 'capabilities/we-media/store/candidateRead.ts'), 'utf8')
    expect(read).toContain('sourceState: CandidateBoardRow[\'sourceState\']')
    expect(read).toContain('boardRowOf(raw, nowMs, source.sourceState, current)')
    const model = readFileSync(join(NEWSROOM_DIR, 'newsroomCandidateModel.ts'), 'utf8')
    expect(model).toContain('export function sourceTextOf(')
    for (const file of ['CandidateDetailRealBody.tsx']) {
      const source = readFileSync(join(NEWSROOM_DIR, file), 'utf8')
      expect(source).toContain('sourceTextOf(')
      expect(source).not.toContain("row.sourceLabel ??")
      expect(source).not.toContain("candidate.sourceLabel ??")
    }
  })

  it('候选池列表卡精简（ee8d996）：只留编号/申猴渠道标签/状态词/正文/userRequest，旧块旧键清零', () => {
    const pools = readFileSync(join(NEWSROOM_DIR, 'CandidatePools.tsx'), 'utf8')
    for (const gone of [
      'cand-by', 'kind-tag', 'cand-intake', 'cand-src', 'cand-meta', 'pool.provider.label',
      'pool.content.', 'pool.sourceLabel', 'pool.enteredAt', 'pool.sourceTime',
      'pool.intake.label', 'pool.intake.validityValue', 'canWriteText', 'sourceTextOf',
      'realValidityText', 'isoOf'
    ]) expect(pools).not.toContain(gone)
    expect(pools).toContain('candidateChannelOf(')
    expect(pools).toContain('cand-channel')
    expect(pools).toContain("lifeText('soon', t)")
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    for (const selector of ['.cand-by', '.kind-tag', '.cand-intake', '.cand-src', '.cand-meta']) {
      expect(css).not.toContain(selector)
    }
    expect(css).toContain('.we-newsroom .cand-channel{')
    // 英文壳 280px 池宽（卡内容 248）：渠道标签+长状态+将过期时顶行折第二行，不被 overflow-x 裁切。
    expect(css).toContain('.we-newsroom .cand-top{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;')
    expect(newsroomText['zh-CN'].pool.channel).toEqual({ hot: '热点', x: 'X', news: '舆情' })
    expect(newsroomText['en-US'].pool.channel).toEqual({ hot: 'Hot topic', x: 'X', news: 'Sentiment' })
    for (const locale of ['zh-CN', 'en-US'] as const) {
      expect('enteredAt' in newsroomText[locale].pool).toBe(false)
      expect('sourceTime' in newsroomText[locale].pool).toBe(false)
      expect('label' in newsroomText[locale].pool.intake).toBe(false)
      expect('validityValue' in newsroomText[locale].pool.intake).toBe(false)
    }
    const model = readFileSync(join(NEWSROOM_DIR, 'newsroomCandidateModel.ts'), 'utf8')
    expect(model).toContain('export function candidateChannelOf(')
    expect(model).not.toContain('canWriteText')
  })

  it('班组工位收紧（用户 04:54）：只留 ws-top 头部，无 ws-lines/meter/固定行高/crew.labels', () => {
    const station = readFileSync(join(NEWSROOM_DIR, 'CrewStation.tsx'), 'utf8')
    expect(station).not.toContain('ws-lines')
    expect(station).not.toContain('meter')
    expect(station).not.toContain('lines')
    const board = readFileSync(join(NEWSROOM_DIR, 'CrewBoard.tsx'), 'utf8')
    expect(board).not.toContain('CrewLine')
    expect(board).not.toContain('crew.labels')
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).not.toContain('.ws-lines')
    expect(css).not.toContain('.ws .meter')
    expect(css).not.toContain('grid-auto-rows:140px')
    expect(css).not.toContain('grid-auto-rows:168px')
    expect(css).toContain('grid-auto-rows:auto')
    expect(css).not.toContain('nr-loadBar')
    expect(css).not.toContain('nr-blink')
    expect('labels' in newsroomText['zh-CN'].crew).toBe(false)
    expect('labels' in newsroomText['en-US'].crew).toBe(false)
  })

  it('入口走殿里头像 surface（newsroom / primary），不走左侧菜单且旧 post-run 已替换', () => {
    expect(weMediaCapabilityManifest.surfaces).toEqual([
      {
        id: 'newsroom',
        kind: 'drawer',
        title: { 'zh-CN': '巳蛇 · 新闻编辑部', 'en-US': 'Snake · Newsroom' },
        component: './ui/newsroom/NewsroomSurface',
        primary: true
      }
    ])
    const productManifest = readFileSync(join(REPO_ROOT, 'products/crypto/product.manifest.ts'), 'utf8')
    expect(productManifest).toContain("id: 'we-media-newsroom'")
    expect(productManifest).toContain("hidden: true")
    const loaders = readFileSync(join(REPO_ROOT, 'capabilities/generated/capabilitySurfaceLoaders.ts'), 'utf8')
    expect(loaders).toContain('"we-media/newsroom"')
    expect(loaders).toContain('module.NewsroomSurface')
    const port = capabilitySurfacesPortFromRegistry()
    expect(port.surfacesOf('we-media').map((surface) => surface.id)).toEqual(['newsroom'])
    resetHallSurfacesPortForTests()
    registerHallSurfacesPort(port)
    expect(hallSurfaceEntryOf('we-media')).toMatchObject({ state: 'open' })
  })

  it('工作记录窄档（≤1240）列表不压成 0 高：.worklog{flex:none} + .worklog-list{flex:0 0 auto;max-height:200px}', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    const start = css.indexOf('@container newsroom (max-width: 1240px)')
    expect(start).toBeGreaterThan(-1)
    const block = css.slice(start, css.indexOf('\n}', start))
    expect(block).toContain('.we-newsroom .worklog{flex:none}')
    expect(block).toContain('.we-newsroom .worklog-list{flex:0 0 auto;max-height:200px}')
    // 宽档（≥1241）仍填满剩余高度、内部滚动。
    expect(css).toContain('.we-newsroom .worklog{position:relative;z-index:3;flex:1 1 auto;min-height:0')
    expect(css).toContain('.we-newsroom .worklog-list{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden')
  })

  it('在编订单网格里的加载/空/读不到状态跨满整行（不占两列中的左半列）', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .hot-grid > .state-view, .we-newsroom .hot-grid > .loading-state{grid-column:1/-1}')
  })

  it('候选池池头按 PRD v24 只显示 入库 {N} / In library {N}（无分母，只用 N）', () => {
    expect(newsroomText['zh-CN'].pool.meta).toBe('入库 {N}')
    expect(newsroomText['en-US'].pool.meta).toBe('In library {N}')
    const pools = readFileSync(join(NEWSROOM_DIR, 'CandidatePools.tsx'), 'utf8')
    expect(pools).toContain("newsroomKey('pool.meta'), { N: state.items.length }")
    expect(pools).not.toContain('stored: state.counts')
    expect(pools).not.toContain('total: state.counts')
  })

  it('顶栏生成帖子按钮：复用平台组件与同一端口，9 态文案逐字对齐，不动两药丸/不新增 IPC/job', () => {
    const topbar = readFileSync(join(NEWSROOM_DIR, 'NewsroomTopBar.tsx'), 'utf8')
    expect(topbar).toContain("import { HallPostGenerationButton } from '@platform/agent-hall/desktop/HallPostGenerationButton'")
    expect(topbar.indexOf('{runtimePill}')).toBeLessThan(topbar.indexOf('{sourcePill}'))
    expect(topbar.indexOf('{sourcePill}')).toBeLessThan(topbar.indexOf('<HallPostGenerationButton'))
    expect(topbar).toContain("newsroomKey('postGeneration.label')")
    expect(topbar).toContain("newsroomKey('postGeneration.notWired')")
    expect(topbar).toContain("newsroomKey('postGeneration.started')")
    expect(topbar).toContain("newsroomKey('postGeneration.scoring')")
    expect(topbar).not.toContain('ipcRenderer')
    expect(topbar).not.toContain('enqueueManual')
    expect(newsroomText['zh-CN'].postGeneration).toEqual({
      label: '生成帖子', running: '正在按评分生成', started: '已开始生成',
      scoring: '候选还在评分，稍后再试', poolEmpty: '现在没有可选的素材',
      unreadable: '读不到候选池，稍后再试', busy: '上一单还在处理，稍后再试',
      failed: '没开始生成，稍后再试',
      notWired: '生成帖子（未接线：主进程桥没连上）'
    })
    expect(newsroomText['en-US'].postGeneration).toEqual({
      label: 'Generate post', running: 'Starting with the top score', started: 'Generation started',
      scoring: 'Candidates are still being scored · try again later',
      poolEmpty: 'No candidate is selectable right now',
      unreadable: "Couldn't read the candidate pools · try again later",
      busy: 'Still processing the last post · try again later',
      failed: "Couldn't start generation · try again later",
      notWired: 'Generate post (not wired: the main-process bridge is not connected)'
    })
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .app{display:grid;grid-template-rows:minmax(56px,auto) 1fr;')
    expect(css).toContain('.we-newsroom .top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;row-gap:6px;min-height:56px;')
    expect(css).toContain('.we-newsroom .pills{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end;margin-left:auto}')
    expect(css).toContain('.we-newsroom .we-nr-top .top{height:auto;min-height:56px;padding-right:48px}')
    expect(css).not.toContain('.we-newsroom .we-nr-top .top{height:56px')
    expect(css).toContain('.we-newsroom .pills .ant-btn{')
    expect(css).toContain('font-size:var(--nr-fs-11);font-weight:650;padding:6px 11px;border-radius:9px;border:1px solid var(--nr-c4)')
    expect(css).toContain('background:linear-gradient(180deg,var(--nr-c26),var(--nr-c54))')
    expect(css).toContain('.we-newsroom .pills .ant-btn:disabled{border-color:var(--nr-c26);background:var(--nr-c54);color:var(--nr-muted);cursor:not-allowed}')
    expect(css).toContain('.we-newsroom .pills .ant-btn:focus-visible{outline:2px solid var(--nr-cyan);outline-offset:2px}')
  })

  it('候选卡右键「生成帖子 / 删除」（§9.12/§9.53）：平台 ContextMenu 两项、键盘可达、不手写菜单、键中英逐字', () => {
    const pools = readFileSync(join(NEWSROOM_DIR, 'CandidatePools.tsx'), 'utf8')
    expect(pools).toContain("import { ContextMenu, type MenuAnchor } from '@platform/ui/components/menu'")
    expect(pools).toContain('onContextMenu')
    expect(pools).toContain("event.key !== 'ContextMenu'")
    expect(pools).toContain("event.shiftKey && event.key === 'F10'")
    expect(pools).not.toContain('role="menu"')
    expect(pools).not.toContain('role="menuitem"')
    expect(pools).not.toContain('ipcRenderer')
    expect(pools).toContain("newsroomKey('candMenu.generate')")
    expect(pools).toContain("newsroomKey('candMenu.aria')")
    expect(pools).toContain("'candMenu.deleteUsing'")
    expect(pools).toContain("'candMenu.delete'")
    expect(pools).toContain("newsroomKey('candMenu.deleted')")
    expect(pools).toContain("newsroomKey('candMenu.deletePicked')")
    expect(pools).toContain("newsroomKey('candMenu.deleteGone')")
    expect(pools).toContain("newsroomKey('candMenu.deleteFailed')")
    expect(pools).toContain("newsroomKey('candMenu.deleteNotWired')")
    expect(pools).toContain("tone: 'danger'")
    expect(newsroomText['zh-CN'].candMenu).toEqual({
      aria: '候选操作',
      generate: '生成帖子',
      started: '已用这条候选起单',
      picked: '这条候选已经被挑走了',
      expired: '这条候选刚刚过期了',
      unusable: '这条候选不能作主内容起单',
      failed: '没起来这一单',
      notWired: '生成帖子未接线',
      delete: '删除',
      deleteUsing: '删除（正在使用，不能删）',
      deleted: '已删除这条候选',
      deletePicked: '这条候选正在使用，不能删',
      deleteGone: '这条候选已经不在池里了',
      deleteFailed: '没删成，再试一次',
      deleteNotWired: '删除未接线'
    })
    expect(newsroomText['en-US'].candMenu).toEqual({
      aria: 'Candidate actions',
      generate: 'Generate post',
      started: 'Post started from this candidate',
      picked: 'This candidate has already been picked',
      expired: 'This candidate has just expired',
      unusable: "This candidate can't be used as the main content",
      failed: "Couldn't start the post",
      notWired: 'Generate post is not wired',
      delete: 'Delete',
      deleteUsing: "Delete (in use — can't delete)",
      deleted: 'Candidate deleted',
      deletePicked: "This candidate is in use and can't be deleted",
      deleteGone: 'This candidate is no longer in the pool',
      deleteFailed: "Couldn't delete — try again",
      deleteNotWired: 'Delete is not wired'
    })
  })

  it('候选卡评分 tag（§9.13 / 39f6443）：两键中英、编号→分数→渠道→状态、样式只用现有 token、不编 0', () => {
    expect(newsroomText['zh-CN'].pool.score).toMatchObject({ tag: '{n} 分', unrated: '未评分' })
    expect(newsroomText['en-US'].pool.score).toMatchObject({ tag: '{n} pts', unrated: 'Not scored' })
    // §9.19.3 评分依据键中英齐（候选详情与帖子详情共用同一块）。
    for (const key of [
      'basisTitle', 'totalLabel', 'originLabel', 'scoredAtLabel', 'timingFolded', 'reasonLabel'
    ] as const) {
      expect(newsroomText['zh-CN'].pool.score[key]).toEqual(expect.any(String))
      expect(newsroomText['en-US'].pool.score[key]).toEqual(expect.any(String))
    }
    for (const key of ['money', 'figure', 'drama', 'timing', 'evidence', 'audience'] as const) {
      expect(newsroomText['zh-CN'].pool.score.dim[key]).toEqual(expect.any(String))
      expect(newsroomText['en-US'].pool.score.dim[key]).toEqual(expect.any(String))
    }
    for (const key of ['hook', 'wallet', 'source', 'writable'] as const) {
      expect('dim' in newsroomText['zh-CN'].pool.score ? (newsroomText['zh-CN'].pool.score.dim as Record<string, unknown>)[key] : undefined).toBeUndefined()
    }
    for (const key of ['gate', 'backfill', 'recheck'] as const) {
      expect(newsroomText['zh-CN'].pool.score.origin[key]).toEqual(expect.any(String))
      expect(newsroomText['en-US'].pool.score.origin[key]).toEqual(expect.any(String))
    }
    for (const key of ['windowExpired', 'offBoard'] as const) {
      expect(newsroomText['zh-CN'].pool.score.timingReason[key]).toEqual(expect.any(String))
      expect(newsroomText['en-US'].pool.score.timingReason[key]).toEqual(expect.any(String))
    }
    const pools = readFileSync(join(NEWSROOM_DIR, 'CandidatePools.tsx'), 'utf8')
    const top = pools.slice(pools.indexOf('<div className="cand-top">'))
    expect(top.indexOf('cand-no')).toBeGreaterThan(-1)
    expect(top.indexOf('cand-no')).toBeLessThan(top.indexOf('cand-score'))
    expect(top.indexOf('cand-score')).toBeLessThan(top.indexOf('cand-channel'))
    expect(pools).toContain("newsroomKey('pool.score.tag'), { n: row.score }")
    expect(pools).toContain("newsroomKey('pool.score.unrated')")
    expect(pools).not.toContain('score ?? 0')
    expect(pools).toContain('Number.isInteger(score)')
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .cand-score{font-family:var(--nr-mono);font-size:var(--nr-fs-9-5);line-height:1.5;padding:0 6px;border-radius:999px;white-space:nowrap;color:var(--nr-c58);border:1px solid var(--nr-c5);background:var(--nr-c38);font-weight:var(--nr-fw-700)}')
    expect(css).toContain('.we-newsroom .cand-score.is-unrated{color:var(--nr-muted);border-style:dashed;background:none;font-weight:500}')
  })

  it('中列重排（90780be）：DOM 顺序 在编→两池→已发、无 CSS order；行模板/318/520 未变、在编未加固定高', () => {
    const body = readFileSync(join(NEWSROOM_DIR, 'NewsroomBody.tsx'), 'utf8')
    const writing = body.indexOf('<WritingPanel')
    const pools = body.indexOf('<CandidatePools')
    const published = body.indexOf('<PublishedPanel')
    expect(writing).toBeGreaterThan(-1)
    expect(writing).toBeLessThan(pools)
    expect(pools).toBeLessThan(published)
    expect(body).not.toContain('order:')
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .mid{grid-template-rows:auto auto minmax(0,1fr)}')
    expect(css).toContain('.we-newsroom .mid{grid-template-rows:auto auto auto}')
    expect(css).toContain('.we-newsroom .cand-list{height:318px;')
    expect(css).toContain('.we-newsroom .news-panel{max-height:520px}')
    expect(css).not.toMatch(/\.we-newsroom \.hot-panel\{[^}]*height:/u)
    expect(css).not.toMatch(/(?:^|[;{]\s*)order:/u)
  })

describe('候选「正在使用」红辉守卫', () => {
  it('内发光红辉使用现有 token、2.4s 呼吸、reduced-motion 停动画保留静态红辉', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .cand.is-using::after')
    expect(css).toContain('inset 0 0 0 1px var(--nr-bear)')
    expect(css).toContain('var(--nr-c85)')
    expect(css).toContain('var(--nr-c82)')
    expect(css).toContain('animation:nr-usingBreathe 2.4s ease-in-out infinite')
    expect(css).toContain('@keyframes nr-usingBreathe{0%,100%{opacity:.55}50%{opacity:1}}')
    expect(css).toContain('@media (prefers-reduced-motion: reduce){.we-newsroom, .we-newsroom *{animation: none !important; transition: none !important}}')
    expect(css).toContain('.we-newsroom .cand-st.using{border-color:var(--nr-c82);color:var(--nr-bear)}')
  })
})
})


describe('候选详情左右两栏独立滚动（2026-12-25 界面口径 f63f2b0）', () => {
  it('固定头部、两列各自滚动、列底留白 20、沿用现有 5px 滚动条、窄档选中候选 620 同高', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('.we-newsroom .detail-body.cand-detail{padding:16px 16px 0;display:flex;flex-direction:column;min-height:0;overflow:hidden;height:100%}')
    expect(css).toContain('.we-newsroom .cand-detail > .refresh-stale,.we-newsroom .cand-detail > .kicker{flex:none}')
    expect(css).toContain('.we-newsroom .cd-cols{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:18px;align-items:stretch;flex:1 1 auto;min-height:0;overflow-wrap:anywhere}')
    expect(css).toContain('.we-newsroom .cd-main,.we-newsroom .cd-side{min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding-bottom:20px;overflow-wrap:anywhere;')
    expect(css).toContain('scrollbar-width:thin;scrollbar-color:var(--nr-c61) transparent}')
    expect(css).toContain('.we-newsroom .cd-main::-webkit-scrollbar,.we-newsroom .cd-side::-webkit-scrollbar{width:5px}')
    expect(css).toContain('.we-newsroom .cd-main::-webkit-scrollbar-thumb,.we-newsroom .cd-side::-webkit-scrollbar-thumb{background:var(--nr-c61);border-radius:999px}')
    const narrowStart = css.indexOf('@container newsroom (max-width: 1240px)')
    expect(narrowStart).toBeGreaterThan(-1)
    const narrow = css.slice(narrowStart, css.indexOf('\n}', narrowStart))
    expect(narrow).toContain('.we-newsroom .detail.is-candidate{height:620px}')
    expect(narrow).toContain('.we-newsroom .detail{grid-column:1 / -1;max-height:none;min-height:0;height:auto}')
    // 宽度不够不堆叠：两列仍 grid 1.25fr/1fr；不新增窄档堆叠规则。
    expect(css).not.toContain('.we-newsroom .cd-cols{display:flex')
    expect(css).not.toContain('.cd-cols{grid-template-columns:minmax(0,1fr)}')
    const body = readFileSync(join(NEWSROOM_DIR, 'NewsroomBody.tsx'), 'utf8')
    expect(body).toContain("panel detail${reads.selection.kind === 'candidate' ? ' is-candidate' : ''}")
    expect(body).toContain("reads.selection.kind === 'candidate' ?")
  })
})
