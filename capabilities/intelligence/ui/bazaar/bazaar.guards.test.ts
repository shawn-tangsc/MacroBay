import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { capabilitySurfaceLoaders } from '@capabilities/generated/capabilitySurfaceLoaders'
import {
  capabilitySurfacesPortFromRegistry,
  registerCapabilitySurfacesPort
} from '@platform/agent-hall/contracts/capabilitySurfaces'
import { hallSurfaceEntryOf, resetHallSurfacesPortForTests } from '@platform/agent-hall/contracts/surfaces'

import { intelligenceCapabilityManifest } from '../../capability.manifest'
import { bazaarText, bazaarTextKeys, fillBazaarTemplate, resolveBazaarText } from '../../i18n/bazaarText'
import { BAZAAR_NEWS_SOURCE_COUNT, bazaarAnalysisTag, bazaarKey, bazaarSourceText } from './bazaarModel'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../../schema/newsSentiment'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { bazaarFixtureSnapshot } from './bazaarFixtureData'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const BAZAAR_DIR = join(REPO_ROOT, 'capabilities/intelligence/ui/bazaar')
const COPY_TABLE = join(REPO_ROOT, 'capabilities/intelligence/i18n/bazaarText.ts')

const STATIC_FILES = new Set(['bazaarFixtureData.ts', 'bazaarFixtureNews.ts', 'bazaar.fixtures.ts'])
const SOURCE_FILES = readdirSync(BAZAAR_DIR)
  .filter((name) => (name.endsWith('.ts') || name.endsWith('.tsx') || name.endsWith('.css')) && !name.includes('.test.'))
  .filter((name) => !STATIC_FILES.has(name))

const BANNED_COPY = ['演示', '示例', '未接入线上', '极性', '强度', '班组流水线']
const RUNTIME_TOKENS = [
  'window' + '.platform',
  'invokeRegisteredMethod',
  'fetch' + '(',
  'XMLHttpRequest',
  'localStorage',
  'sessionStorage',
  'products.invoke',
  'agentHall',
  'URLSearchParams'
]

function sourceOf(name: string): string {
  return readFileSync(join(BAZAAR_DIR, name), 'utf8')
}

/** 取出以 `header` 开头、大括号配平的整段 CSS 块。 */
function cssBlock(css: string, header: string): string {
  const start = css.indexOf(header)
  expect(start, header).toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let index = start; index < css.length; index += 1) {
    const char = css[index]
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) return css.slice(start, index + 1)
    }
  }
  throw new Error(`unbalanced css block: ${header}`)
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === 'assets') continue
      walk(full, out)
    } else if (/\.(ts|tsx|css)$/u.test(entry) && !entry.includes('.test.')) out.push(full)
  }
  return out
}

afterEach(() => { resetHallSurfacesPortForTests() })

describe('申猴 · 情报黑市：静态还原守卫', () => {
  it('可见文案全走能力自持中英码表，两套键集完全相同且无空值', () => {
    const zh = bazaarTextKeys('zh-CN')
    const en = bazaarTextKeys('en-US')
    expect([...zh].sort()).toEqual([...en].sort())
    expect(zh.has('brand.title')).toBe(true)
    expect(resolveBazaarText('zh-CN', 'brand.title')).toBe('申猴 · 情报黑市')
    expect(resolveBazaarText('en-US', 'brand.title')).toBe('Monkey · Intelligence Bazaar')
    expect(fillBazaarTemplate('抓取 {time} · {count} 条', { time: 'x', count: 3 })).toBe('抓取 x · 3 条')
    const values = (node: unknown): string[] => {
      if (typeof node === 'string') return [node]
      if (node === null || typeof node !== 'object') return []
      return Object.values(node as Record<string, unknown>).flatMap(values)
    }
    expect(values(bazaarText['zh-CN']).every((value) => value.trim() !== '')).toBe(true)
    expect(values(bazaarText['en-US']).every((value) => value.trim() !== '')).toBe(true)
    expect(bazaarText['zh-CN'].kind).toMatchObject({
      exploit: '漏洞利用', halt: '暂停交易·提现', listing: '上币·上线', delisting: '下架·停止交易',
      etfApproval: 'ETF 审批', enforcement: '执法·处罚', macroRelease: '宏观数据发布',
      policy: '政策·监管规则', marketMove: '行情波动', etfFlow: 'ETF 资金流',
      capitalFlow: '资金流', corporate: '公司动态', other: '其他'
    })
    expect(Object.keys(bazaarText['zh-CN'].source)).toHaveLength(9)
    const resolve = (key: string, params?: Readonly<Record<string, string | number>>): string =>
      resolveBazaarKeyText('zh-CN', key, params)
    // X 长文在读者内容面统一显示 X（产品 2026-12-23 终审）；配置面的「X 长文」不在这里。
    expect(bazaarText['zh-CN'].source.xArticles).toBe('X')
    expect(bazaarText['en-US'].source.xArticles).toBe('X')
    expect(bazaarSourceText('x-articles', resolve)).toBe('X')
    // Phase 2 的两个 X 源不提前登记（不显示、不假就绪）。
    expect(bazaarSourceText('x-accounts', resolve)).toBe('')
    expect(bazaarSourceText('x-bloggers', resolve)).toBe('')
  })

  it('测试夹具保留 v2 真实导出样本：热点 10 / 舆情 60 / 有判读 11 / 巡榜 2，且不夹带预格式化时刻', () => {
    const snapshot = bazaarFixtureSnapshot
    expect(snapshot.hotTopics).toHaveLength(10)
    expect(snapshot.news).toHaveLength(60)
    expect(snapshot.news.filter((item) => item.analyzed)).toHaveLength(11)
    expect(snapshot.patrol).toHaveLength(2)
    expect(snapshot.meta.hotCount).toBe(10)
    expect(snapshot.meta.hotExpired).toBe(true)
    expect(snapshot.meta.sentimentCount).toBe(60)
    expect(snapshot.hotTopics[0]?.tag).toContain('美联储')
    expect(snapshot.news[0]?.id).toMatch(/^item-/u)
    expect(Object.keys(snapshot.meta)).not.toContain('hotCapturedAtHk')
    expect(snapshot.news.every((item) => !('publishedHk' in item))).toBe(true)
    for (const item of snapshot.news) {
      expect(Number.isFinite(Date.parse(item.publishedAt)), item.id).toBe(true)
    }
    expect(Number.isFinite(Date.parse(snapshot.meta.hotCapturedAt))).toBe(true)
  })

  it('en-US 复核文案按产品经理口径（14 处 + 一致性 5 处 + deepRead 读者词）', () => {
    const en = bazaarText['en-US']
    expect(en.news.whyTitle).toBe('Why it was analysed')
    expect(en.news.formula).toBe('Checklist score {score} = 4×{s1} + 2×{s2} + 2×{s3} + 2×{s4} + 3×{s5}')
    expect(en.news.checksTitle).toBe('Readings checked')
    expect(en.news.deepReviewTitle).toBe('Send for deep review?')
    expect(en.news.kind).toBe('Event kind')
    expect(en.pill.running).toBe('{who} · Analysing')
    expect(en.slip.discussing).toBe('{n} views')
    expect(en.hot.discussing).toBe('{n} views')
    expect(bazaarText['zh-CN'].slip.discussing).toBe('浏览 {n}')
    expect(bazaarText['zh-CN'].hot.discussing).toBe('浏览 {n}')
    expect('discussing' in en.news).toBe(false)
    expect('discussing' in bazaarText['zh-CN'].news).toBe(false)
    expect(en.news.excerptTitle).toBe('Body excerpt (first {n} chars of the stored original, {m} in total)')
    expect(en.news.excerptTitleNoFull).toBe('Body excerpt (first {n} chars of the stored original)')
    expect(en.news.emptyBody).toBe('No body or interpretation stored for this item.')
    expect(en.stage.flowMonkey).toBe('Monkey final review')
    expect('idle' in en.pill).toBe(false)
    expect('source' in en.pill).toBe(false)
    expect('rule' in en.pill).toBe(false)
    expect('statusIdle' in en.stage).toBe(false)
    expect('idle' in en.stage).toBe(false)
    expect(en.stage.stateUnknown).toBe('Status unknown')
    expect(en.stage.crew).toMatchObject({ running: 'Running', queued: 'Queued', idle: 'Idle' })
    expect(en.stage.crewTask).toEqual({
      hotClassify: 'Hot topic classification',
      hotPatrol: 'Hot topic patrol',
      hotSummary: 'Hot topic recap',
      bloggerLead: 'Post impact review',
      bloggerValue: 'Information value review',
      working: 'Working'
    })
    expect(en.stage.statusPattern).toBe('{state}: {subject}')
    expect(en.stage.flowQingWatch).toBe('Qingwei · Watching the board')
    expect(en.slip.scanPattern).toBe('{who} · {state}')
    expect(en.slip.blogger).toBe('Blogger post')
    expect('noTask' in en.stage).toBe(false)
    expect('terminal' in en).toBe(false)
    expect('linkTitle' in en.news).toBe(false)
    expect(en.news.quotes).toBe('Quotes')
    expect(en.stage.flowQing).toBe('Qingwei · Fetch')
    expect(en.stage.flowMo).toBe('Mowei · Distill')
    expect(en.news.deepReadYes).toBe('Yes')
    expect(en.news.deepReadNo).toBe('No')
    expect(en.news.deepReadUnanswered).toBe('Not answered')
    expect(en.news.scoreStateAdmission).toContain('This page does not fill in a score.')
    expect(bazaarText['zh-CN'].news.deepReadYes).toBe('是')
    expect(bazaarText['zh-CN'].news.deepReadNo).toBe('否')
    expect(bazaarText['zh-CN'].news.deepReadUnanswered).toBe('未回答')
  })

  it('静态边界：bazaar 目录与文案表没有 IPC/存储/网络调用，没有演示或旧口径词', () => {
    const files = walk(BAZAAR_DIR)
    expect(files.length).toBeGreaterThan(10)
    const scan = [...files, COPY_TABLE]
    for (const file of scan) {
      const source = readFileSync(file, 'utf8')
      for (const token of RUNTIME_TOKENS) {
        expect(source.includes(token), `${file}: ${token}`).toBe(false)
      }
    }
    for (const file of scan) {
      const source = readFileSync(file, 'utf8')
      for (const word of BANNED_COPY) {
        expect(source.includes(word), `${file}: ${word}`).toBe(false)
      }
    }
    // 静态页没有忙碌预览开关（?task=busy 不进产品）。
    expect(files.map((file) => readFileSync(file, 'utf8')).join('\n')).not.toContain('task=busy')
  })

  it('青尾/墨尾头像用内联 SVG（最新 v2 稿），不再引用旧 PNG，mask id 走 useId', () => {
    const files = walk(BAZAAR_DIR)
    const joined = files.map((file) => readFileSync(file, 'utf8')).join('\n')
    expect(joined).not.toContain('deputy-qingwei.png')
    expect(joined).not.toContain('deputy-mowei.png')
    const badge = readFileSync(join(BAZAAR_DIR, 'DeputyBadge.tsx'), 'utf8')
    expect(badge).toContain('useId()')
    expect(badge).toContain('viewBox="0 0 100 100"')
    expect(badge).toContain('fill="currentColor"')
    expect(badge).toContain('mask')
    expect(badge).toContain('x="-25" y="-25" width="150" height="150"')
    expect(badge).toContain('M33.32 41.56')
    expect(badge).toContain('className="badge trait-av"')
    for (const role of ['body', 'head', 'face', 'earL', 'earR', 'tail']) {
      expect(badge).toContain(`data-role="${role}"`)
    }
    expect(badge).not.toContain('eyeMask-monkey-qing')
    expect(badge).not.toContain('eyeMask-monkey-mo')
  })

  it('样式按原稿 v1 容器断点、作用域 token、默认动效与 reduced-motion 真停', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('container-type:size')
    expect(css).toContain('@container (max-width:1240px)')
    expect(css).toContain('@container (min-width:641px) and (min-height:941px)')
    expect(css).not.toContain('vh')
    expect(css).not.toMatch(/@media\s*\(max-width/u)
    expect(css).toContain('prefers-reduced-motion')
    expect(css).toContain('animation: none !important')
    expect(css).toContain('transition: none !important')
    // 原稿 v1 默认就播动画：不再有把空闲态动画全停的规则。
    expect(css).not.toContain('[data-task="idle"]')
    expect(css).not.toContain('@container (max-width:1000px)')
    expect(css).toContain('.mi-bazaar--surface .side-drawer')
    expect(css).toContain('.mi-bazaar .dep .badge')
    expect(css).not.toContain('img.badge')
    expect(css).toContain('.mi-bazaar .brand .brand-title')
    expect(css).toContain('.mi-bazaar--surface .side-drawer__header{background:var(--bz-c52);border-bottom-color:var(--bz-c13);color:var(--bz-text)}')
    expect(css).toContain('.mi-bazaar--surface .side-drawer__header h2{color:var(--bz-text)')
    expect(css).toContain('.mi-bazaar--surface .side-drawer__header .icon-button{color:var(--bz-muted)}')
    expect(css).toContain('--bz-bg:')
    expect(css).not.toContain(':root{')
    expect(css).not.toMatch(/font-size:\s*\d+px/u)
    expect(css).not.toMatch(/font-weight:\s*(?!var\()[\w]+/u)
    expect(css).not.toMatch(/\bcolor:\s*#[0-9a-fA-F]{3,8}/u)
    // 静态组件源码里可见文案不写字面量：顶栏/面板/详情中文句子只应出现在静态数据/文案表。
    for (const name of SOURCE_FILES.filter((file) => file.endsWith('.tsx') || file.endsWith('.ts'))) {
      const source = sourceOf(name)
      expect(/[\u4e00-\u9fff]{2,}/u.test(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), name).toBe(false)
    }
  })

  it('断点：≤1240 两列 380px + 舞台 height:auto + 详情落底撑满；641–1240 任意高度中列与舞台同行同高（1080×1920 也命中）；>1240 三栏 420px 不动', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    // 1440/1280 三栏（>1240）保持原列宽 420px，不受两列档改动影响。
    expect(css).toContain('.mi-bazaar .main{display:grid;grid-template-columns:420px minmax(0,1.2fr) minmax(300px,.85fr);')
    const twoCol = cssBlock(css, '@container (max-width:1240px)')
    expect(twoCol).toContain('grid-template-columns:380px minmax(0,1fr)')
    expect(twoCol).not.toContain('470px')
    expect(twoCol).toContain('.mi-bazaar .stage-panel{height:auto;align-self:start}')
    expect(twoCol).toContain('grid-template-rows:auto minmax(320px,1fr)')
    expect(twoCol).toContain('.mi-bazaar .detail{grid-column:1 / -1;max-height:none;min-height:0;height:100%}')
    expect(css).not.toContain('@container (max-width:1240px) and (max-height:1560px)')
    expect(css).not.toContain('@container (min-width:641px) and (max-width:1240px) and (max-height:1560px)')
    // 舞台与中列同行同高对 641–1240 的所有高度生效（不再带 max-height 限制；1080×1920 也命中）。
    const short = cssBlock(css, '@container (min-width:641px) and (max-width:1240px)')
    expect(short).toContain('.mi-bazaar .app{height:auto;min-height:100cqh;grid-template-rows:56px auto}')
    expect(short).not.toContain('align-content:start')
    expect(short).toContain('.mi-bazaar .main{height:auto;min-height:0;grid-template-rows:auto minmax(320px,1fr)}')
    expect(short).toContain('.mi-bazaar .mid{height:0;min-height:100%}')
    expect(short).not.toContain('max-height')
    expect(short).not.toContain('840px')
    expect(short).not.toContain('.mi-bazaar .stage-panel{height:840px}')
    expect(short).not.toContain('.mi-bazaar .hot-panel')
    expect(short).not.toContain('.mi-bazaar .detail{')
    expect(css).not.toContain('grid-template-rows:840px 620px')
    expect(css).not.toContain('grid-template-rows:560px 620px')
    expect(css).not.toContain('.mi-bazaar .stage-panel{height:560px}')
    // ≤640 单列不命中同行同高规则（规则带 min-width:641px）；>1240 三栏也不命中。
    expect(css).not.toContain('and (max-height:1900px)')
    // 更窄单列兜底（≤640）不得命中 1080 窗口内容区（约 1036）。
    const narrowHeader = '@container (max-width:640px)'
    expect(cssBlock(css, narrowHeader)).toContain('grid-template-columns:minmax(0,1fr)')
    expect(cssBlock(css, narrowHeader)).toContain('.mi-bazaar .hot-panel{flex:none;max-height:34cqh}')
    expect(cssBlock(css, narrowHeader)).toContain('.mi-bazaar .news-panel{flex:none;height:clamp(280px,46cqh,420px)}')
    const wrapHeader = '@container (max-width:520px)'
    expect(cssBlock(css, wrapHeader)).toContain('.mi-bazaar .top{flex-wrap:wrap;height:auto;padding:10px 12px;gap:8px}')
    const narrowMax = Number(/max-width:(\d+)px/u.exec(narrowHeader)?.[1] ?? '0')
    expect(narrowMax).toBeGreaterThan(0)
    expect(narrowMax).toBeLessThan(1036)
    // 1080 内容区落在 761–1240 之间，命中上面的两列 + 详情落底。
    expect(1036).toBeLessThanOrEqual(1240)
  })

  it('641–1240 两列恢复 3:4 场景（378×504）与全息盘原位置（撤回 §2.18 的 1:1 三行）；>1240 与 ≤640 不变', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .scene{position:relative;z-index:2;width:100%;aspect-ratio:540/720;')
    expect(css).toContain('.mi-bazaar .scene .hero{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 0%;')
    expect(css).toContain('.mi-bazaar .holo{position:absolute;left:5.5%;top:33.5%;')
    // 上一轮 §2.18 把左舞台再缩一档的三行必须撤回。
    expect(css).not.toContain('.mi-bazaar .scene{aspect-ratio:1/1}')
    expect(css).not.toContain('.mi-bazaar .scene .hero{object-position:50% 13.7%}')
    expect(css).not.toContain('.mi-bazaar .holo{top:40.1%}')
    const narrow = cssBlock(css, '@container (max-width:640px)')
    expect(narrow).not.toContain('aspect-ratio:1/1')
    expect(narrow).not.toContain('object-position:50% 13.7%')
    // 641–1240 同行同高块（任意高度）：中列收矮到舞台同高，不再把左舞台缩高。
    const aligned = cssBlock(css, '@container (min-width:641px) and (max-width:1240px)')
    expect(aligned).toContain('.mi-bazaar .mid{height:0;min-height:100%}')
    expect(aligned).toContain('.mi-bazaar .main{height:auto;min-height:0;grid-template-rows:auto minmax(320px,1fr)}')
    expect(aligned).not.toContain('aspect-ratio')
    expect(aligned).not.toContain('object-position')
  })

  it('§2.19 舞台真实状态：只有 running 脉冲、无假 busy 进度条、作者未知不挂申猴、几何稳定', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .scene{position:relative;z-index:2;width:100%;aspect-ratio:540/720;flex:0 1 auto;')
    expect(css).toContain('.mi-bazaar .monkey-status[data-state="running"] .dot{background:var(--bz-cyan);box-shadow:0 0 8px var(--bz-cyan);animation:bz-pulse 1.2s infinite}')
    expect(css).toContain('.mi-bazaar .slip .prog{display:none}')
    expect(css).toContain('.mi-bazaar .dep.is-running .badge{animation:bz-badgePulse 2.4s ease-in-out infinite}')
    expect(css).toContain('.mi-bazaar .dep.is-running .st .dot{animation:bz-pulse .9s infinite}')
    expect(css).not.toContain('.meter')
    expect(css).not.toContain('bz-loadBar')
    expect(css).toContain('@container (min-width:641px){\n  .mi-bazaar .dep-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.8em}\n  .mi-bazaar .monkey-status{min-height:63.8px}\n}')
    expect(css).toContain('@container (min-width:1241px){\n  .mi-bazaar .monkey-status{min-height:60.6px}\n}')
    expect(css).toContain('  .mi-bazaar .monkey-status{min-height:48.7px}')
    const zh = bazaarText['zh-CN']
    expect('idle' in zh.stage).toBe(false)
    expect(zh.stage.stateUnknown).toBe('状态未知')
    expect(zh.stage.stateUnknown).toBe('状态未知')
    expect(zh.stage.statusPattern).toBe('{state}：{subject}')
    expect(zh.stage.flowQingWatch).toBe('青尾 盯榜')
    expect(zh.slip.scanPattern).toBe('{who} · {state}')
    expect(zh.slip.blogger).toBe('博主帖')
    expect(zh.pill.running).toBe('{who} · 正在分析')
    expect(zh.stage.crew).toMatchObject({ running: '运行中', queued: '排队中', idle: '空闲' })
    expect(zh.stage.crewTask).toEqual({
      hotClassify: '热点分类',
      hotPatrol: '热点盯榜',
      hotSummary: '热点综述',
      bloggerLead: '观点研判',
      bloggerValue: '信息价值判定',
      working: '处理中'
    })
    expect('monkey' in zh.stage).toBe(false)
    expect('monkey' in bazaarText['en-US'].stage).toBe(false)
    for (const key of ['statusNews', 'statusHot', 'statusHotPrefix', 'statusHotRank', 'statusHotSuffix', 'busyQing', 'busyMo']) {
      expect(Object.keys(zh.stage), key).not.toContain(key)
    }
    for (const key of ['scanHot', 'scanNews']) expect(Object.keys(zh.slip), key).not.toContain(key)
    expect(Object.keys(zh.pill)).not.toContain('busy')
    const stage = readFileSync(join(BAZAAR_DIR, 'StagePanel.tsx'), 'utf8')
    expect(stage).toContain('bazaarAnalysisTag')
    expect(stage).toContain('data-state')
    expect(stage).toContain('stage.statusPattern')
    expect(stage).not.toContain('stage.statusNews')
    expect(stage).not.toContain('stage.busyQing')
    expect(stage).not.toContain('slip.scanNews')
    expect(stage).not.toContain("bazaarKey('stage.monkey')")
    expect(stage).toContain('squad.members.map')
    expect(stage).not.toContain('title={title}')
    const top = readFileSync(join(BAZAAR_DIR, 'BazaarTopBar.tsx'), 'utf8')
    expect(top).toContain("bazaarKey('pill.running')")
    expect(top).not.toContain('pill.busy')
    expect(top).not.toContain('BUSY')
  })

  it('分析结论两张卡：证据卡 / 判断卡分组与 ≥560 容器并排', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .analysis-cards{container-type:inline-size;margin-top:13px}')
    expect(css).toContain('.mi-bazaar .analysis-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start}')
    const wide = cssBlock(css, '@container (min-width:560px)')
    expect(wide).toContain('.mi-bazaar .analysis-grid{grid-template-columns:repeat(2,minmax(0,1fr))}')
    expect(css).toContain('.mi-bazaar .analysis-card--judgement::before')
    expect(css).toContain('.mi-bazaar .analysis-card:only-child{grid-column:1/-1}')
    const detail = readFileSync(join(BAZAAR_DIR, 'NewsDetail.tsx'), 'utf8')
    expect(detail).toContain('analysis-card analysis-card--evidence')
    expect(detail).toContain('analysis-card analysis-card--judgement')
    for (const modifier of [
      'analysis-section--audience', 'analysis-section--impact', 'analysis-section--extracted',
      'analysis-section--readings', 'analysis-section--invalidation', 'analysis-section--decision'
    ]) {
      expect(detail).toContain(modifier)
    }
  })

  it('v3 紧凑版：热点全量 2 列同宽紧凑卡（不设前 5 上限、>5 只限高内部滚动），新闻紧凑行与面板头收紧', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .hot-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;padding:8px 10px 9px;overflow:auto}')
    expect(css).toContain('.mi-bazaar .hot-panel--many .hot-grid{min-height:0}')
    expect(css).toContain('@container (min-width:641px) and (max-width:949px){\n  .mi-bazaar .hot-panel--many{max-height:296px}\n}')
    expect(css).toContain('@container (min-width:950px) and (max-width:1015px){\n  .mi-bazaar .hot-panel--many{max-height:256px}\n}')
    expect(css).toContain('@container (min-width:1016px) and (max-width:1240px){\n  .mi-bazaar .hot-panel--many{max-height:224px}\n}')
    expect(css).toContain('@container (min-width:1241px) and (max-width:1429px){\n  .mi-bazaar .hot-panel--many{max-height:272px}\n}')
    expect(css).toContain('@container (min-width:1430px){\n  .mi-bazaar .hot-panel--many{max-height:240px}\n}')
    expect(cssBlock(css, '@container (max-width:640px)')).toContain('.mi-bazaar .hot-panel{flex:none;max-height:34cqh}')
    // 第 5 张与其它卡同宽、只落左格：不再有跨行规则，也没有占位卡/新元素。
    expect(css).not.toContain('.hot-card:last-child:nth-child(odd)')
    expect(css).not.toMatch(/\.mi-bazaar \.hot-card[^{}]*\{[^}]*grid-column/u)
    expect(css).toContain('.mi-bazaar .hot-card{text-align:left;padding:6px 8px;border-radius:9px;')
    expect(css).toContain('.mi-bazaar .hot-card .title{font-size:var(--bz-fs-12);line-height:1.35;font-weight:var(--bz-fw-600);display:-webkit-box;-webkit-line-clamp:2;')
    expect(css).not.toContain('.mi-bazaar .hot-card .foot')
    expect(css).toContain('.mi-bazaar .news-panel .panel-h{padding:9px 12px 7px;gap:8px}')
    expect(css).toContain('.mi-bazaar .news-panel .filters button{padding:2px 6px}')
    expect(css).toContain('grid-template-columns:44px minmax(0,1fr);gap:8px;align-items:start}')
    expect(css).toContain('.mi-bazaar .news-item .ttl{font-size:var(--bz-fs-12-5);line-height:1.35;font-weight:var(--bz-fw-600);display:-webkit-box;-webkit-line-clamp:2;')
    const hotPanel = readFileSync(join(BAZAAR_DIR, 'HotTopicsPanel.tsx'), 'utf8')
    expect(hotPanel).toContain('hot-panel--many')
    expect(hotPanel).toContain('items.length > 5')
    const model = readFileSync(join(BAZAAR_DIR, 'bazaarModel.ts'), 'utf8')
    expect(model).not.toContain('BAZAAR_HOT_VISIBLE_LIMIT')
    expect(model).toContain('bazaarHotTopicKey')
    expect(model).not.toContain('.slice(0, BAZAAR_HOT_VISIBLE_LIMIT)')
    expect(hotPanel).not.toContain('bazaarHotKindText')
    expect(hotPanel).not.toContain('className="kind"')
    expect(hotPanel).not.toContain('hot.coin')
    const flow = readFileSync(join(BAZAAR_DIR, 'NewsFlowPanel.tsx'), 'utf8')
    expect(flow).not.toContain('time.listDay')
    expect(flow).toContain('className="when">{time.listTime(item.publishedAt)}</div>')
  })

  it('博主帖块：中列第三块、文案终审键、只读字段与样式、无白名单/源关闭整块隐藏', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .mid{display:grid;grid-template-rows:auto minmax(0,1fr) minmax(0,0.72fr);gap:10px;min-height:0}')
    expect(css).toContain('.mi-bazaar .mid.mid--no-bloggers{grid-template-rows:auto minmax(0,1fr)}')
    expect(css).toContain('.mi-bazaar .blogger-panel .panel-h{padding:10px 12px 8px}')
    expect(css).toContain('.mi-bazaar .blogger-list{overflow:auto;padding:4px 6px 8px;min-height:0;flex:1}')
    expect(css).toContain('.mi-bazaar .blogger-card{position:relative;padding:7px 9px 8px;border-radius:10px;border:1px solid var(--bz-c89);background:var(--bz-c90);margin-bottom:6px}')
    expect(css).toContain('.mi-bazaar .blogger-open{position:absolute;inset:0;z-index:1;')
    expect(css).toContain('.mi-bazaar .blogger-card:hover,.mi-bazaar .blogger-card.active{border-color:var(--bz-c60);background:var(--bz-c39)}')
    expect(css).toContain('.mi-bazaar .blogger-detail{width:100%;text-align:left}')
    expect(css).not.toContain('max-width:720px')
    expect(css).toContain('.mi-bazaar .blogger-media-grid[data-count="1"]{grid-template-columns:minmax(0,1fr)}')
    expect(css).toContain('.mi-bazaar .blogger-text{font-size:var(--bz-fs-12);line-height:1.55;color:var(--bz-c38);display:-webkit-box;-webkit-line-clamp:3;')
    // 列表里不存在展开/收起：没有 expanded 覆盖、没有 toggle 按钮样式。
    expect(css).not.toContain('.blogger-card.expanded')
    expect(css).not.toContain('.blogger-toggle')
    expect(css).toContain('.mi-bazaar .blogger-link{')
    expect(css).toContain('.mi-bazaar .blogger-link{position:relative;z-index:2;')
    expect(cssBlock(css, '@container (max-width:640px)')).toContain('.mi-bazaar .blogger-panel{flex:none;height:clamp(260px,36cqh,340px)}')
    expect(bazaarText['zh-CN'].bloggers).toEqual({
      title: '博主帖', subtitle: '博主的观点与解读', emptyNoPosts: '最近 7 天没有带图或视频的博主帖',
      unavailable: '博主帖没有读出来：{reason}', original: '原帖', truncated: '只显示前 {n} 字',
      detailKicker: '博主帖 · 观点', detailTextUnavailable: '这条帖子的正文没有读出来',
      openItem: '查看这条博主帖：@{handle}',
      mediaAltPhoto: '博主帖配图', mediaAltVideo: '博主帖视频封面', mediaAltGif: '博主帖动图封面',
      mediaOpen: '打开原帖', mediaGifBadge: '动图',
      mediaImageUnavailable: '图片没有读出来', mediaCoverUnavailable: '封面没有读出来',
      collectionSuccess: '采集成功 {time}', collectionFailed: '采集失败 {time}',
      collectionNone: '尚未采集', collectionUnreadable: '采集状态没有读出来',
      metrics: {
        views: '浏览 {n}', replies: '回复 {n}', reposts: '转发 {n}', likes: '点赞 {n}', bookmarks: '收藏 {n}',
        capturedAt: '采集于 {time}', viewsGrowth: '浏览增速约 {n}/小时'
      }
    })
    expect(bazaarText['en-US'].bloggers).toEqual({
      title: 'Blogger posts', subtitle: 'Opinion and commentary from bloggers',
      emptyNoPosts: 'No blogger posts with images or video in the last 7 days.', unavailable: 'Blogger posts could not be read: {reason}',
      original: 'Original post', truncated: 'Showing the first {n} characters.',
      detailKicker: 'Blogger post · Opinion', detailTextUnavailable: "This post's text could not be read",
      openItem: 'View this blogger post: @{handle}',
      mediaAltPhoto: 'Photo in the blogger post', mediaAltVideo: 'Video cover in the blogger post', mediaAltGif: 'GIF cover in the blogger post',
      mediaOpen: 'Open original post', mediaGifBadge: 'GIF',
      mediaImageUnavailable: 'Image could not be read', mediaCoverUnavailable: 'Cover could not be read',
      collectionSuccess: 'Collection succeeded {time}', collectionFailed: 'Collection failed {time}',
      collectionNone: 'Not collected yet', collectionUnreadable: 'Collection status could not be read',
      metrics: {
        views: '{n} views', replies: '{n} replies', reposts: '{n} reposts', likes: '{n} likes', bookmarks: '{n} bookmarks',
        capturedAt: 'Captured {time}', viewsGrowth: 'View growth ~{n}/hour'
      }
    })
    expect(bazaarText['zh-CN'].detail.empty).toBe('点选热点、舆情或博主帖，查看详情')
    expect(bazaarText['en-US'].detail.empty).toBe('Select a hot topic, news item, or blogger post to view details')
    expect(Object.keys(bazaarText['zh-CN'].bloggers)).not.toContain('expand')
    expect(Object.keys(bazaarText['zh-CN'].bloggers)).not.toContain('collapse')
    // 不落「无白名单 / 接口未恢复 / 提示句」键。
    const allKeys = [...bazaarTextKeys('zh-CN')]
    expect(allKeys.some((key) => key.includes('emptyNoWhitelist') || key.includes('emptyNotReady') || key.includes('Hint'))).toBe(false)
    const panel = readFileSync(join(BAZAAR_DIR, 'BloggersPanel.tsx'), 'utf8')
    for (const forbidden of ['magnitude', 'polarity', 'analysisState', 'autoAnalysis', 'badge-kind', 'analysis-tag', 'dangerouslySetInnerHTML']) {
      expect(panel, forbidden).not.toContain(forbidden)
    }
    // no-posts 才是读者空态；no-whitelist / source-disabled 整块不显示（由读口 cause 决定）。
    const model = readFileSync(join(BAZAAR_DIR, 'bloggersModel.ts'), 'utf8')
    expect(model).toContain("view.cause === 'no-posts' ? 'empty' : 'hidden'")
    expect(model).toContain('isHttpBloggerUrl')
    // 页面与殿里抽屉都用能力自持的真实博主帖 client。
    expect(readFileSync(join(BAZAAR_DIR, 'BazaarPageEntry.tsx'), 'utf8')).toContain('bloggerFeedClient')
    expect(readFileSync(join(BAZAAR_DIR, 'BazaarSurface.tsx'), 'utf8')).toContain('bloggerFeedClient')
  })

  it('博主帖详情媒体：单图按原比例完整显示，2–4 张网格不拉伸/不裁切', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .blogger-media-grid{display:grid;gap:6px;align-items:start}')
    expect(css).toContain('.mi-bazaar .blogger-media-tile{position:relative;display:block;min-width:0;border-radius:8px;')
    expect(css).toContain('.mi-bazaar .blogger-media-tile img{display:block;width:100%;height:auto}')
    expect(css).toContain('.mi-bazaar .blogger-media-tile.is-failed{display:flex;align-items:center;justify-content:center;min-height:120px}')
    // 单图/网格都不再套固定 16:9 与 max-height，也不再用 cover 裁切（只查博主媒体规则，不误伤品牌图/舞台图）。
    const mediaRules = css.split('\n').filter((line) => line.includes('blogger-media')).join('\n')
    expect(mediaRules).not.toContain('aspect-ratio:16/9')
    expect(mediaRules).not.toContain('object-fit:cover')
    expect(mediaRules).not.toContain('max-height:200px')
  })

  it('详情卡撑满剩余可视高度：≥1241 保持三栏满高，641–1240 与 ≤640 用 minmax(320px,1fr) 并卡内滚动', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .detail{display:flex;flex-direction:column;min-height:0;height:100%;contain:size}')
    expect(css).toContain('.mi-bazaar .detail-body{padding:16px 16px 20px;flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain}')
    expect(css).not.toContain('620px')
    expect(css).not.toContain('calc(100cqh - 24px)')
    const twoColumn = cssBlock(css, '@container (max-width:1240px)')
    expect(twoColumn).toContain('grid-template-rows:auto minmax(320px,1fr)')
    expect(twoColumn).toContain('.mi-bazaar .detail{grid-column:1 / -1;max-height:none;min-height:0;height:100%}')
    const midColumn = cssBlock(css, '@container (min-width:641px) and (max-width:1240px)')
    expect(midColumn).toContain('.mi-bazaar .app{height:auto;min-height:100cqh;grid-template-rows:56px auto}')
    expect(midColumn).not.toContain('align-content:start')
    expect(midColumn).toContain('.mi-bazaar .main{height:auto;min-height:0;grid-template-rows:auto minmax(320px,1fr)}')
    const singleColumn = cssBlock(css, '@container (max-width:640px)')
    expect(singleColumn).toContain('.mi-bazaar .app{height:auto;min-height:100cqh;grid-template-rows:auto auto}')
    expect(singleColumn).toContain('grid-template-rows:auto auto minmax(320px,1fr)')
    expect(singleColumn).toContain('height:auto;min-height:0;align-items:start')
    expect(singleColumn).toContain('.mi-bazaar .detail{grid-column:1;height:100%}')
    expect(singleColumn).not.toContain('.mi-bazaar .detail-body{height:auto')
  })

  it('博主帖标题栏来源 meta：沿用 panel-h meta 小字、右对齐不挤标题，四态键与读口接线齐备', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .panel-h .meta{font-family:var(--bz-mono);font-size:var(--bz-fs-10);color:var(--bz-muted)}')
    expect(css).toContain('.mi-bazaar .blogger-panel .panel-h .meta{flex:none;margin-left:auto;white-space:nowrap;line-height:1.35}')
    expect(css).toContain('.mi-bazaar .panel-h h2{font-size:var(--bz-fs-13);font-weight:var(--bz-fw-650);letter-spacing:.02em;white-space:nowrap}')
    const panel = readFileSync(join(BAZAAR_DIR, 'BloggersPanel.tsx'), 'utf8')
    expect(panel).toContain("bloggers.collectionSuccess")
    expect(panel).toContain("bloggers.collectionFailed")
    expect(panel).toContain("bloggers.collectionNone")
    expect(panel).toContain("bloggers.collectionUnreadable")
    expect(panel).toContain('className="meta"')
    expect(panel).not.toContain('aria-live')
    for (const entry of ['BazaarPageEntry.tsx', 'BazaarSurface.tsx']) {
      expect(readFileSync(join(BAZAAR_DIR, entry), 'utf8'), entry).toContain('sourceHealthClient')
    }
  })

  it('博主帖互动指标：五项只读行、整串 mono 小字、采集时刻只在详情、无 quotes 展示键', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .metrics-row{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 10px;margin-top:6px;font-family:var(--bz-mono);font-size:var(--bz-fs-10);line-height:1.35;color:var(--bz-muted)}')
    expect(css).toContain('.mi-bazaar .metrics-row .metric{white-space:nowrap;font-variant-numeric:tabular-nums}')
    expect(css).toContain('.mi-bazaar .metrics-row .captured-at{font-size:var(--bz-fs-9-5)}')
    expect(css).toContain('.mi-bazaar .blogger-detail .metrics-row{margin-top:10px}')
    expect(css).not.toContain('.metrics-row button')
    expect(Object.keys(bazaarText['zh-CN'].bloggers.metrics)).toEqual([
      'views', 'replies', 'reposts', 'likes', 'bookmarks', 'capturedAt', 'viewsGrowth'
    ])
    expect(Object.keys(bazaarText['zh-CN'].bloggers.metrics)).not.toContain('quotes')
    expect(readFileSync(join(BAZAAR_DIR, 'BloggersPanel.tsx'), 'utf8')).toContain('BloggerMetricsRow')
    const detail = readFileSync(join(BAZAAR_DIR, 'BloggerDetail.tsx'), 'utf8')
    expect(detail).toContain('BloggerMetricsRow')
    expect(detail).toContain('showCapturedAt')
  })

  it('热点状态槽按 v3 第 5 张同宽后 5 条紧凑卡常态高度保高（182/239/182/215/166/239/166/239；状态态 meta 隐藏、头行 39）', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .hot-state{grid-column:1/-1;min-height:182px;')
    expect(css).toContain('@container (min-width:1241px) and (max-width:1360px) and (max-height:940px)')
    expect(cssBlock(css, '@container (min-width:1241px) and (max-width:1360px) and (max-height:940px)')).toContain('min-height:239px')
    expect(cssBlock(css, '@container (max-width:1240px) and (min-height:941px)')).toContain('min-height:182px')
    expect(cssBlock(css, '@container (max-width:1036px) and (min-height:941px)')).toContain('min-height:215px')
    expect(cssBlock(css, '@container (max-width:900px) and (max-height:940px)')).toContain('min-height:239px')
    expect(cssBlock(css, '@container (max-width:420px)')).toContain('min-height:239px')
    expect(css).not.toContain('min-height:222px')
    expect(css).not.toContain('min-height:198px')
    expect(css).not.toContain('min-height:200px')
    expect(css).not.toContain('min-height:486px')
    expect(css).not.toContain('min-height:503px')
  })

  it('分析状态 tag：五态色 token、10px/600/行高 12+1px 边框=14px、meta 首位；不用 StatusPill、不占粉色', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .analysis-tag{display:inline-flex;align-items:center;flex:none;white-space:nowrap;font-family:var(--bz-mono);font-size:var(--bz-fs-10);font-weight:var(--bz-fw-600);line-height:12px;padding:0 6px;border-radius:999px;border:1px solid color-mix(in srgb,var(--bz-tag-color) 38%,transparent);background:color-mix(in srgb,var(--bz-tag-color) 12%,transparent);color:var(--bz-tag-color)}')
    expect(css).toContain('.mi-bazaar .analysis-tag--published{--bz-tag-color:var(--bz-lime)}')
    expect(css).toContain('.mi-bazaar .analysis-tag--queued{--bz-tag-color:var(--bz-gold)}')
    expect(css).toContain('.mi-bazaar .analysis-tag--running{--bz-tag-color:var(--bz-cyan)}')
    expect(css).toContain('.mi-bazaar .analysis-tag--not-triggered{--bz-tag-color:var(--bz-vio)}')
    expect(css).toContain('.mi-bazaar .analysis-tag--no-record{--bz-tag-color:var(--bz-muted)}')
    expect(css).not.toMatch(/\.mi-bazaar \.analysis-tag[^{]*\{[^}]*--bz-tag-color:var\(--bz-mag\)/u)
    const flow = readFileSync(join(BAZAAR_DIR, 'NewsFlowPanel.tsx'), 'utf8')
    expect(flow).not.toContain('StatusPill')
    expect(flow).not.toContain('status-pill')
    const tagIndex = flow.indexOf('analysis-tag')
    const kindIndex = flow.indexOf('badge-kind')
    const sourceIndex = flow.indexOf("{source === ''")
    const symbolsIndex = flow.indexOf('item.symbols.length')
    expect(tagIndex).toBeGreaterThan(-1)
    expect(tagIndex).toBeLessThan(kindIndex)
    expect(kindIndex).toBeLessThan(sourceIndex)
    expect(sourceIndex).toBeLessThan(symbolsIndex)
  })

  it('分析状态文案终审：五态词中英短词、hover/aria 模板、9 个原因句逐字与门户旧键不动', () => {
    const zh = bazaarText['zh-CN'].analysisState
    const en = bazaarText['en-US'].analysisState
    expect(zh.label).toEqual({
      published: '已分析', queued: '已排上队', running: '正在分析', notTriggered: '未触发', noRecord: '没有触发记录'
    })
    expect(en.label).toEqual({
      published: 'Analysed', queued: 'Queued', running: 'Analysing', notTriggered: 'Not triggered', noRecord: 'No trigger record'
    })
    expect(zh.withReason).toBe('{state}：{reason}')
    expect(en.withReason).toBe('{state}: {reason}')
    expect(zh.reasonUnknown).toBe('原因没记录')
    expect(en.reasonUnknown).toBe('reason not recorded')
    expect(zh.aria).toBe('分析状态：{state}')
    expect(en.aria).toBe('Analysis status: {state}')
    expect(zh.ariaWithReason).toBe('分析状态：{state}，{reason}')
    expect(en.ariaWithReason).toBe('Analysis status: {state}, {reason}')
    expect(Object.keys(zh.reasons).sort()).toEqual([
      'deep-read-declined', 'market-state-cooldown', 'sentiment-before-enabled', 'sentiment-below-magnitude',
      'sentiment-invalid-time', 'sentiment-magnitude-absent', 'sentiment-no-judgment', 'sentiment-no-story-key',
      'sentiment-rules-engine', 'sentiment-stale', 'signal-batch-oversized', 'signal-repeated-failure-backoff'
    ])
    expect(Object.keys(en.reasons).sort()).toEqual(Object.keys(zh.reasons).sort())
    expect(zh.reasons['market-state-cooldown']).toBe('离上一条新闻排上队不到一小时，这条这次没排上')
    expect(en.reasons['market-state-cooldown']).toBe('Less than an hour after the previous news item was queued, so this one was not queued this time')
    expect(zh.reasons['signal-repeated-failure-backoff']).toBe('这条规则连续几次都没跑成，先停下等人工处理；手动跑一次成功即可恢复自动分析')
    expect(en.reasons['signal-repeated-failure-backoff']).toBe('This rule failed several times in a row, so it is paused; one successful manual run restores automatic analysis')
    expect(zh.reasons['signal-batch-oversized']).toBe('这次要分析的新闻太多，挤在了一批里没能提交，下一轮会重新分批')
    expect(en.reasons['signal-batch-oversized']).toBe('Too many stories landed in one batch for the submission to carry; they are split again next round')
    expect(zh.reasons['sentiment-rules-engine']).toBe('规则判断，不触发自动分析')
    expect(zh.reasons['sentiment-stale']).toBe('发布已超过 3 小时')
    expect(zh.reasons['deep-read-declined']).toBe('不值得深读')
    expect(zh.reasons['sentiment-below-magnitude']).toBe('量级不到进列表的门槛')
    expect(zh.reasons['sentiment-magnitude-absent']).toBe('还没有量级判定')
    expect(zh.reasons['sentiment-no-story-key']).toBe('挑不出实体，无法归并')
    expect(zh.reasons['sentiment-before-enabled']).toBe('早于自动分析启用的时刻')
    expect(zh.reasons['sentiment-invalid-time']).toBe('时间读不出来，不判断')
    expect(zh.reasons['sentiment-no-judgment']).toBe('这条新闻的判定暂时读不到')
    expect(en.reasons['sentiment-stale']).toBe('published more than 3 hours ago')
    expect(en.reasons['sentiment-below-magnitude']).toBe('below the list threshold')
    // 门户旧键保持原路径（本次只加 bazaar 自持键）。
    const portalCopy = readFileSync(join(REPO_ROOT, 'capabilities/intelligence/ui/news-sentiment/newsSentimentAutoAnalysisCopy.ts'), 'utf8')
    expect(portalCopy).toContain("const BASE = 'pages.intelligence.portal.newsSentiment.autoAnalysis'")
    expect(portalCopy).toContain('text(`${BASE}.noRecord`)')
    expect([...bazaarTextKeys('zh-CN')].some((key) => key.includes('portal'))).toBe(false)
  })

  it('未触发原因码映射：market-state-cooldown 等三条出产品终审句，未知码仍兜底「原因没记录」', () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
      resolveBazaarKeyText('zh-CN', key, params)
    const cases: readonly [string, string][] = [
      ['market-state-cooldown', '离上一条新闻排上队不到一小时，这条这次没排上'],
      ['signal-repeated-failure-backoff', '这条规则连续几次都没跑成，先停下等人工处理；手动跑一次成功即可恢复自动分析'],
      ['signal-batch-oversized', '这次要分析的新闻太多，挤在了一批里没能提交，下一轮会重新分批'],
      ['something-unknown', '原因没记录']
    ]
    for (const [reasonCode, reason] of cases) {
      const tag = bazaarAnalysisTag({ state: 'not-triggered', reasonCode }, t)
      expect(tag?.label).toBe('未触发')
      expect(tag?.title, reasonCode).toBe(`未触发：${reason}`)
      expect(tag?.aria, reasonCode).toBe(`分析状态：未触发，${reason}`)
    }
  })

  it('设置入口与副标题计数：平台 IconButton 同键同文、count 取 schema 单一真源、≤520 .pills 贴右', () => {
    const topBar = readFileSync(join(BAZAAR_DIR, 'BazaarTopBar.tsx'), 'utf8')
    expect(topBar).toContain("import { IconButton } from '@platform/ui/components/icon-button'")
    expect(topBar).toContain("import { Settings } from 'lucide-react'")
    expect(topBar).toContain("ariaLabelKey={bazaarKey('settings.open')}")
    expect(topBar).toContain("tooltipKey={bazaarKey('settings.open')}")
    expect(topBar).toContain('size="sm"')
    expect(topBar).toContain('variant="plain"')
    expect(topBar).toContain('BAZAAR_NEWS_SOURCE_COUNT')
    expect(topBar).toContain('onOpenSettings === undefined ? null')
    // 不写手写按钮：齿轮必须走平台 IconButton。
    expect(topBar).not.toContain('<button')
    const zh = bazaarText['zh-CN']
    const en = bazaarText['en-US']
    expect(zh.settings.open).toBe('情报黑市设置')
    expect(en.settings.open).toBe('Intelligence settings')
    expect(zh.brand.sub).toBe('观潮 / MacroBay · {count} 个新闻源 · 热点另榜')
    expect(en.brand.sub).toBe('MacroBay · {count} news sources · hot topics on a separate board')
    // count 取配置的新闻源清单（与准入/评分同一真源），不取 availableSources。
    expect(BAZAAR_NEWS_SOURCE_COUNT).toBe(NEWS_SENTIMENT_SOURCE_IDS.length)
    expect(BAZAAR_NEWS_SOURCE_COUNT).toBe(9)
    expect(bazaarText['zh-CN'].source.blockbeatsNewsflash).toBe('BlockBeats 律动')
    expect(bazaarText['en-US'].source.blockbeatsNewsflash).toBe('BlockBeats')
    expect(NEWS_SENTIMENT_SOURCE_IDS).not.toContain('x-accounts')
    expect(NEWS_SENTIMENT_SOURCE_IDS).not.toContain('x-bloggers')
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(cssBlock(css, '@container (max-width:520px)')).toContain('.mi-bazaar .pills{margin-left:auto}')
    // 不覆盖平台 IconButton 样式、不加齿轮专属颜色。
    expect(css).not.toContain('.mi-bazaar .pills .icon-button')
    expect(css).not.toContain('.mi-bazaar .top .icon-button')
    // 殿里抽屉永不传设置回调，所以没有齿轮。
    const surface = readFileSync(join(BAZAAR_DIR, 'BazaarSurface.tsx'), 'utf8')
    expect(surface).not.toContain('onOpenSettings')
  })

  it('通用 button 重置排除平台 IconButton 且保持 (0,1,1) 低优先级；齿轮用平台默认色，抽屉标题行暗底特例仅限 header', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar button:not(:where(.icon-button)){font:inherit;color:inherit;background:none;border:none;cursor:pointer}')
    expect(css).not.toMatch(/\.mi-bazaar button\{/u)
    // 不允许用不带 :where 的 :not(.icon-button)：那会把重置抬到 (0,2,1)，压过热点卡/舆情行/错误态按钮。
    expect(css).not.toContain('.mi-bazaar button:not(.icon-button)')
    const resetLine = css.split('\n').find((line) => line.startsWith('.mi-bazaar button:not('))
    expect(resetLine).toBeDefined()
    const resetSelector = resetLine!.slice(0, resetLine!.indexOf('{'))
    const specificity = (selector: string): readonly [number, number, number] => {
      let text = selector.replace(/:where\([^()]*\)/gu, ' ')
      text = text.replace(/:(?:not|is)\(([^()]*)\)/gu, ' $1 ')
      const ids = (text.match(/#[A-Za-z_][\w-]*/gu) ?? []).length
      const classes = (text.match(/\.[A-Za-z_][\w-]*|\[[^\]]*\]/gu) ?? []).length
      const rest = text.replace(/#[A-Za-z_][\w-]*|\.[A-Za-z_][\w-]*|\[[^\]]*\]|:[A-Za-z-]+(?:\([^)]*\))?/gu, ' ')
      const elements = rest.split(/[\s>+~]+/u).filter((token) => token !== '' && token !== '*').length
      return [ids, classes, elements]
    }
    const compare = (left: readonly [number, number, number], right: readonly [number, number, number]): number =>
      left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
    const reset = specificity(resetSelector)
    expect(reset).toEqual([0, 1, 1])
    // 本页自绘按钮与平台错误态按钮的规则至少是 (0,2,0)，必须高于通用重置才能保留默认底/边框/强调色。
    for (const competitor of [
      '.mi-bazaar .hot-card',
      '.mi-bazaar .news-item',
      '.mi-bazaar .filters button',
      '.state-view--error .state-view__action'
    ]) {
      expect(compare(reset, specificity(competitor)), competitor).toBeLessThan(0)
    }
    // 本页顶栏/齿轮不写颜色覆盖（平台 IconButton 给 --muted / hover / focus）。
    expect(css).not.toMatch(/\.mi-bazaar \.(?:top|pills)[^{]*\.icon-button/u)
    // 既有抽屉标题行暗底特例仍保留，且不扩散到抽屉正文（正文里的 IconButton 不在本页）。
    expect(css).toContain('.mi-bazaar--surface .side-drawer__header .icon-button{color:var(--bz-muted)}')
    expect(css).not.toContain('.mi-bazaar--surface .side-drawer__body .icon-button')
  })

  it('班组卡 2 列网格、动态全量渲染、无终端/进度条；标题链接不新增元素、无原链接段', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    const deputies = cssBlock(css, '.mi-bazaar .deputies')
    expect(deputies).toContain('display:grid')
    expect(deputies).toContain('grid-template-columns:repeat(2,minmax(0,1fr))')
    expect(deputies).toContain('overflow-y:auto')
    expect(deputies).toContain('height:203.6px')
    expect(cssBlock(css, '@container (min-width:421px) and (max-width:640px)')).toContain('.mi-bazaar .deputies{height:172.8px}')
    expect(cssBlock(css, '@container (min-width:641px) and (min-height:941px)')).toContain('.mi-bazaar .deputies{height:215.6px}')
    expect(css).not.toContain('.mi-bazaar .term')
    expect(css).not.toContain('.mi-bazaar .dep .meter')
    const terminal = readFileSync(join(BAZAAR_DIR, 'DeputyTerminal.tsx'), 'utf8')
    expect(terminal).not.toContain('className="term"')
    expect(terminal).not.toContain('useEffect')
    expect(terminal).not.toContain('setTimeout')
    expect(terminal).not.toContain('className="meter"')
    expect(terminal).not.toContain('role="button"')
    const detail = readFileSync(join(BAZAAR_DIR, 'NewsDetail.tsx'), 'utf8')
    expect(detail).toContain('className="title-link"')
    expect(detail).not.toContain('news.linkTitle')
    expect(detail).not.toContain('target="_blank" rel="noreferrer">{item.url}')
  })

  it('产品路径不再 import 静态夹具（快照只留作测试夹具）', () => {
    const productFiles = walk(BAZAAR_DIR).filter((file) => {
      const name = file.slice(file.lastIndexOf('/') + 1)
      return !name.includes('.test.') && !name.includes('.fixtures.') && !name.startsWith('bazaarFixture')
    })
    for (const file of productFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source, file).not.toContain('bazaarFixture')
      expect(source, file).not.toContain('bazaarStatic')
      expect(source, file).not.toContain('bazaar.fixtures')
    }
  })

  it('解读两段阅读卡与行内链接样式：≥680 容器两列、prose 13/1.75/100%、链接青虚线', () => {
    const css = readFileSync(join(BAZAAR_DIR, 'bazaar.css'), 'utf8')
    expect(css).toContain('.mi-bazaar .read-stack{container-type:inline-size;margin-top:14px}')
    const wide = cssBlock(css, '@container (min-width:680px)')
    expect(wide).toContain('.mi-bazaar .read-grid{grid-template-columns:repeat(2,minmax(0,1fr))}')
    expect(css).toContain('.mi-bazaar .read-copy{position:relative;min-width:0;padding:11px 13px 12px;border-radius:12px;')
    expect(css).toContain('border-left:2px solid var(--bz-cyan)')
    expect(css).toContain('.mi-bazaar .read-copy--market{border-left-color:var(--bz-vio)}')
    expect(css).toContain('.mi-bazaar .prose{font-family:inherit;font-size:var(--bz-fs-13);line-height:1.75;letter-spacing:.01em;color:var(--bz-text);white-space:normal;overflow-wrap:anywhere;word-break:normal}')
    expect(css).toContain('.mi-bazaar .prose a{color:var(--bz-cyan);text-decoration:none;border-bottom:1px dashed var(--bz-c67)')
    expect(css).toContain('.mi-bazaar .prose a:focus-visible{')
    const detail = readFileSync(join(BAZAAR_DIR, 'NewsDetail.tsx'), 'utf8')
    expect(detail).toContain('className="read-stack"')
    expect(detail).toContain('read-copy--fact')
    expect(detail).toContain('read-copy--market')
    expect(detail).not.toContain('dangerouslySetInnerHTML')
  })

  it('入口走殿里头像 surface（bazaar / primary），不占左侧产品主菜单；生成物有装载器', () => {
    expect(intelligenceCapabilityManifest.surfaces).toEqual([
      {
        id: 'bazaar',
        kind: 'drawer',
        title: { 'zh-CN': '申猴 · 情报黑市', 'en-US': 'Monkey · Intelligence Bazaar' },
        component: './ui/bazaar/BazaarSurface',
        primary: true
      }
    ])
    const productManifest = readFileSync(join(REPO_ROOT, 'products', 'crypto', 'product.manifest.ts'), 'utf8')
    // 隐藏页：不进左侧菜单 / 「打开页面」菜单 / 默认落点，只由首页申猴节点按 capabilityId 命中。
    expect(productManifest).toContain("id: 'intelligence-bazaar'")
    expect(productManifest).toContain("capabilityId: 'intelligence'")
    expect(productManifest).toContain("module: './desktop/pages/intelligence-bazaar'")
    const generated = readFileSync(join(REPO_ROOT, 'products', 'generated', 'shellRegistry.ts'), 'utf8')
    expect(generated).toContain('routePath: "/crypto/intelligence-bazaar"')
    expect(generated).toContain('capabilityId: "intelligence"')
    expect(generated).toContain('hidden: true')
    expect(Object.keys(capabilitySurfaceLoaders)).toContain('intelligence/bazaar')
    const port = capabilitySurfacesPortFromRegistry()
    expect(port.surfacesOf('intelligence').map((surface) => surface.id)).toEqual(['bazaar'])
    registerCapabilitySurfacesPort()
    expect(hallSurfaceEntryOf('intelligence')).toMatchObject({ state: 'open' })
    expect(bazaarKey('brand.title')).toBe('pages.intelligence.bazaar.brand.title')
  })
  it('热点 0 条空态键：state.hotNoneMarket 中英逐字，旧键 hotNoneUseful 不再存在', () => {
    expect(bazaarText['zh-CN'].state.hotNoneMarket).toBe('这一轮没有市场热点')
    expect(bazaarText['en-US'].state.hotNoneMarket).toBe('No market hot topics this round.')
    expect(Object.keys(bazaarText['zh-CN'].state)).not.toContain('hotNoneUseful')
    expect(Object.keys(bazaarText['en-US'].state)).not.toContain('hotNoneUseful')
    // 与「尚未抓取」成对，保语义不被混用。
    expect(bazaarText['zh-CN'].state.hotNotCaptured).toBe('尚未抓取热点榜')
    expect(bazaarText['en-US'].state.hotNotCaptured).toBe('No hot board has been captured yet.')
  })
})
