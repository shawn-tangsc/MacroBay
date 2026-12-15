#!/usr/bin/env node
/**
 * Owner: apps/desktop-shell renderer / shell/bypass（量测脚本，不进 CI）。
 *
 * 为什么要有它：2026-12-05 页签塌成一条（视图只占 180px），而**用例全绿**——因为用例从不量尺寸。
 * 修完 CSS 之后，光靠"断言 CSS 文本里有 height:100%"也不够：那只证明规则写着，不证明它算出来是满的。
 *
 * 这里用**真渲染**（本机 Google Chrome 的 headless 模式，不是 jsdom/happy-dom）打开一份最小页面，
 * 换入仓库里**真实的三个样式表**，量出被量元素的高度，并给一份"把规则注掉"的对照。
 *
 * 用法：
 *   node scripts/check-bypass-layout.mjs
 *   node scripts/check-bypass-layout.mjs --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
 *
 * 判据（任一不满足即非零退出）：
 *   ① 页签：被量元素高度 == 内容区高度（塌陷时它只有内容高）
 *   ② 对照：把 `.bypass-embed-page__surface` 规则去掉后，高度必须明显变小（证明这次量的是那条规则）
 *   ③ 抽屉：被量元素高度 == 抽屉正文高度（两边一致）
 *
 * 2026-12-05 首次实测（1400 宽、内容区 780 高）：
 *   页签（正常）                 780×780 / 780×780   ← 修复后
 *   页签（注掉 __surface 规则）   780×22  / 780×780   ← 这就是"塌了"的样子（真机上当时是 180，含状态块内距）
 *   抽屉（正常）                 757×757 / 757×757
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.cwd()
const BYPASS_DIR = join(ROOT, 'apps/desktop-shell/src/renderer/src/shell/bypass')
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const args = process.argv.slice(2)
const chromeFlag = args.indexOf('--chrome')
const chrome = chromeFlag >= 0 ? args[chromeFlag + 1] : DEFAULT_CHROME

/** 一份样式表的真实内容：脚本量的是仓库里那份，不是抄一份。 */
const css = (file) => readFileSync(join(BYPASS_DIR, file), 'utf8')

const STYLES_CSS = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')
const WORKSHEET_CSS = readFileSync(join(ROOT, 'apps/desktop-shell/src/renderer/src/shell/workspace/workspaceLayout.css'), 'utf8')
const PAGE_CSS = css('bypassEmbedPage.css')
const DRAWER_CSS = css('bypassEmbedDrawer.css')
const SURFACE_CSS = css('bypassEmbedSurface.css')

/** 内容区高度：给一个确定值，量出来的数才能互相比较。 */
const CONTENT_HEIGHT = 780
const DRAWER_HEIGHT = 800
const DRAWER_HEADER = 56

/** 把页签那条「被量元素」规则整条去掉——这是"塌了"的样子，必须比正常版明显小。 */
function withoutSurfaceRule(text) {
  const start = text.indexOf('.bypass-embed-page__surface {')
  if (start < 0) return text
  const end = text.indexOf('}', start) + 1
  return text.slice(0, start) + text.slice(end)
}

/** 量到的东西写进 DOM，Chrome `--dump-dom` 就能带回来（不依赖 CDP）。 */
const REPORT_SCRIPT = `
<script>
  const rect = (id) => {
    const node = document.getElementById(id);
    if (node === null) return null;
    const box = node.getBoundingClientRect();
    return { height: Math.round(box.height * 10) / 10, width: Math.round(box.width * 10) / 10 };
  };
  const payload = { target: rect('target'), host: rect('host') };
  document.title = 'measured';
  document.body.setAttribute('data-measure', JSON.stringify(payload));
</script>`

function pageHtml(pageCss, surfaceCss = SURFACE_CSS) {
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${pageCss}</style><style>${surfaceCss}</style>
<style>html,body{margin:0;padding:0;height:${CONTENT_HEIGHT}px;background:#111}</style>
</head><body>
<div id="host" class="bypass-embed-page">
  <div id="target" class="bypass-embed-page__surface">
    <div class="bypass-embed-surface__status">正在启动它自己的界面…</div>
  </div>
</div>
${REPORT_SCRIPT}
</body></html>`
}

function drawerHtml() {
  // 抽屉的上下文：header 在正文之外（原生视图不许盖住它），正文 body 才是矩形。
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${DRAWER_CSS}</style><style>${SURFACE_CSS}</style>
<style>html,body{margin:0;padding:0;height:${DRAWER_HEIGHT}px;background:#111}
#drawer{position:fixed;inset:0;display:flex;flex-direction:column;background:#222}
#drawer-header{height:${DRAWER_HEADER}px;flex:none;background:#333}</style>
</head><body>
<div id="drawer">
  <header id="drawer-header">AI（直连）</header>
  <div id="host" class="bypass-embed-drawer__body" style="flex:1;min-height:0">
    <div class="bypass-embed-drawer__fill">
      <div id="target" class="bypass-embed-drawer__surface">
        <div class="bypass-embed-surface__status">正在启动它自己的界面…</div>
      </div>
    </div>
  </div>
</div>
${REPORT_SCRIPT}
</body></html>`
}

function measure(html, dir, name) {
  const file = join(dir, `${name}.html`)
  writeFileSync(file, html, 'utf8')
  const dom = execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    `--window-size=1400,${CONTENT_HEIGHT + 120}`,
    '--virtual-time-budget=2000',
    '--dump-dom',
    `file://${file}`
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  const match = /data-measure="([^"]+)"/u.exec(dom)
  if (match === null) throw new Error(`没能从 ${name} 的渲染结果里读到测量值`)
  return JSON.parse(match[1].replace(/&quot;/gu, '"'))
}

/** 页签条多一个子元素（提示行/守卫框）时，页面宿主必须仍然拿走剩余高度——2026-12-05 实测塌成 22。 */
/**
 * 页签条**多一个子元素**（提示行/守卫框）时，页面宿主必须仍拿走剩余高度。
 *
 * 这里用的是**仓库里真实的 workspaceLayout.css + 真实类名**，不是我另写一份 flex：
 * 2026-12-05 那次就是「.workspace-tab-strip 是两行 grid、多一个子元素就把宿主挤进隐式 auto 行」，
 * 复刻这份结构 + 真实样式，才能让「删掉 flex 改动」真的红。
 */
function stackedStripHtml() {
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${STYLES_CSS}</style><style>${WORKSHEET_CSS}</style>
<style>${css('bypassEmbedPage.css')}</style><style>${SURFACE_CSS}</style>
<style>html,body{margin:0;padding:0;height:${CONTENT_HEIGHT}px;background:#111}</style>
</head><body>
<div class="app-shell">
  <aside class="global-sidebar"></aside>
  <main class="app-main">
    <div class="page-body" id="pageBody">
      <div class="workspace-tab-strip" id="strip">
        <div class="workspace-tab-strip-bar" id="bar"><div class="workspace-tablist"><button class="workspace-tab">AI（直连）</button></div></div>
        <div class="workspace-tab-notice" id="notice" role="status">页签达到上限，请先关一个</div>
        <div class="workspace-page-host" id="host">
          <section class="workspace-page-host-panel" data-active="true">
            <div class="workspace-page-body" data-page-body="bypass">
              <div class="bypass-embed-page" id="page">
                <div id="target" class="bypass-embed-page__surface">
                  <div class="bypass-embed-surface__status">正在启动它自己的界面…</div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </main>
</div>
<script>
  const h = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height * 10) / 10;
  document.body.setAttribute('data-measure', JSON.stringify({
    target: { width: Math.round(document.getElementById('target').getBoundingClientRect().width), height: h('target') },
    host: { width: Math.round(document.getElementById('host').getBoundingClientRect().width), height: h('host') },
    strip: h('strip'), bar: h('bar'), notice: h('notice'),
    pageBody: h('pageBody')
  }));
</script></body></html>`
}

/**
 * 真机那条链（2026-12-05 18:07 日志）：父级量到 1822，但它的 **computed height 是 auto**
 * （被 flex/grid 拉伸），于是 `height:100%` 解析不出来、子元素退回内容高 120。
 *
 * 这一页把父级强制成 `height:auto` —— 正是真机的形态 —— 看页面根还铺不铺满。
 * 判据：`position:absolute; inset:0` 认父级**已用**内框，所以必须仍然等于父级高度。
 */
function autoParentHtml() {
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${STYLES_CSS}</style><style>${WORKSHEET_CSS}</style>
<style>${css('bypassEmbedPage.css')}</style><style>${SURFACE_CSS}</style>
<style>
html,body{margin:0;padding:0;height:${CONTENT_HEIGHT}px;background:#111}
/* 真机：父级被拉伸、但 computed height 是 auto */
.workspace-page-body { height: auto !important; }
</style></head><body>
<div class="app-shell">
  <aside class="global-sidebar"></aside>
  <main class="app-main">
    <div class="page-body">
      <div class="workspace-tab-strip">
        <div class="workspace-tab-strip-bar"><div class="workspace-tablist"><button class="workspace-tab">AI（直连）</button></div></div>
        <div class="workspace-page-host" id="host">
          <section class="workspace-page-host-panel" data-active="true">
            <div class="workspace-page-body" data-page-body="bypass" id="pageBody">
              <div class="bypass-embed-page" id="page">
                <div id="target" class="bypass-embed-page__surface">
                  <div class="bypass-embed-surface__status">正在启动它自己的界面…</div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </main>
</div>
<script>
  const h = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height * 10) / 10;
  document.body.setAttribute('data-measure', JSON.stringify({
    target: { width: Math.round(document.getElementById('target').getBoundingClientRect().width), height: h('target') },
    host: { width: Math.round(document.getElementById('host').getBoundingClientRect().width), height: h('host') },
    pageBody: h('pageBody')
  }));
</script></body></html>`
}

function main() {
  if (!existsSync(chrome)) {
    console.error(`找不到 Chrome：${chrome}\n用 --chrome <路径> 指定，或另找一台有 Chrome 的机器。`)
    process.exit(2)
  }
  const dir = mkdtempSync(join(tmpdir(), 'bypass-layout-'))
  try {
    const normal = measure(pageHtml(PAGE_CSS), dir, 'page')
    const collapsed = measure(pageHtml(withoutSurfaceRule(PAGE_CSS)), dir, 'page-collapsed')
    // 真机 2026-12-05 的真实形态：**整份页面样式没有被加载**（import 被删掉了），
    // 于是 .bypass-embed-page 没有任何规则，高度＝内容高。这才是那次 120px 的成因。
    const unstyled = measure(pageHtml('', SURFACE_CSS), dir, 'page-unstyled')
    const drawer = measure(drawerHtml(), dir, 'drawer')

    const rows = [
      ['页签（正常）', normal.target, normal.host],
      ['页签（注掉规则＝塌陷对照）', collapsed.target, collapsed.host],
      ['页签（整份样式没加载＝真机形态）', unstyled.target, unstyled.host],
      ['抽屉（正常）', drawer.target, drawer.host]
    ]
    console.log('被量元素 / 宿主（真渲染，CSS px）：')
    for (const [label, target, host] of rows) {
      console.log(`  ${label.padEnd(26)} target=${target.width}×${target.height}  host=${host.width}×${host.height}`)
    }

    const problems = []
    if (Math.abs(normal.target.height - normal.host.height) > 1) {
      problems.push(`页签没铺满：target=${normal.target.height} host=${normal.host.height}`)
    }
    // 「样式没加载」这一对照必须明显小于正常版——今天真机就是它（120 vs 1822）。
    if (unstyled.target.height >= normal.target.height * 0.5) {
      problems.push(`对照无效：整份页面样式不加载时仍有 ${unstyled.target.height}，说明它本来就撑得满`)
    }
    if (collapsed.target.height >= normal.target.height * 0.5) {
      problems.push(`对照无效：注掉规则后仍有 ${collapsed.target.height}，说明这条规则不是决定高度的那个`)
    }
    if (Math.abs(normal.target.width - normal.host.width) > 1) {
      problems.push(`页签没铺满宽度：target=${normal.target.width} host=${normal.host.width}`)
    }
    if (Math.abs(drawer.target.height - drawer.host.height) > 1) {
      problems.push(`抽屉没铺满：target=${drawer.target.height} host=${drawer.host.height}`)
    }
    // 第二段：页签条多一个子元素（提示行）时，宿主必须仍然铺满剩余高度。
    const stacked = measure(stackedStripHtml(), dir, 'page-stacked')
    console.log(`  ${'页签条多一条提示行'.padEnd(24)} target=${stacked.target.width}×${stacked.target.height}  host=${stacked.host.width}×${stacked.host.height}`)
    // 判据不能用「target == host」：塌的时候两者一起塌，等式照样成立（最容易被糊过去的地方）。
    // 也不能用「页签条 − 工具条 − 提示行」：页签条自己也会跟着塌，基准一起掉。
    // 所以拿**内容区**（.page-body，高度来自 .app-shell 的网格行）当基准：宿主必须吃掉它的绝大部分。
    if (stacked.target.height < stacked.pageBody * 0.8) {
      problems.push(`页签条多一个子元素时宿主塌了：target=${stacked.target.height}，内容区=${stacked.pageBody}（要求 ≥ 80%）`)
    }

    // 第三段：父级 computed height 是 auto（真机形态），页面根仍必须铺满父级的已用内框。
    const autoParent = measure(autoParentHtml(), dir, 'page-auto-parent')
    console.log(`  ${'父级高度由内容撑（不是拉伸时）'.padEnd(24)} target=${autoParent.target.width}×${autoParent.target.height}  pageBody=${autoParent.pageBody}`)
    if (Math.abs(autoParent.target.height - autoParent.pageBody) > 1) {
      problems.push(`父级是 auto 时又塌了：target=${autoParent.target.height} pageBody=${autoParent.pageBody}（应当相等——绝对铺满认已用内框）`)
    }

    if (problems.length > 0) {
      for (const problem of problems) console.error(`✗ ${problem}`)
      process.exit(1)
    }
    console.log('✓ 页签与抽屉都铺满宿主；注掉规则后确实塌陷（对照成立）')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

main()
