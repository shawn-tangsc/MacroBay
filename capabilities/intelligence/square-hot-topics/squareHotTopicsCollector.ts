import {
  squareHotTopicsPolicy,
  type SquareHotTopicsCapture,
  type SquareHotTopicsFailureReason
} from '../contracts/squareHotTopics'
import { classifySquareTrends, looksLikeChallengePage } from './squareTrendsPayload'

/**
 * 抓一次热门话题：分类顺序即口径（架构师 2026-12-06 定的四条，顺序固定）。
 *
 * 取数窗口由**平台**提供（`readPlatformPage`，平台不认识任何站点与 WAF），产品只给三样：
 * 打开哪个地址、等什么就绪、就绪后取什么。挑战页判定在**产品侧**——平台把 `html` 交回来就是为这件事。
 *
 * 失败码是我这边六个，与平台四个的映射：
 * - 平台 `proxy-required`（有效直连，没配代理）→ 我 `proxy-required`；
 * - 平台 `proxy-unavailable`（配了但路走不通）→ 我 `proxy-unavailable`；
 * - 平台 `window-failed`（建窗失败 / `render-process-gone`）→ 我 `window-failed`；
 * - 平台 `render-timeout` + `html` 含挑战特征 → 我 `waf-blocked`；不含 → `render-timeout`。
 *
 * 为什么要看 `html`：挑战页在真浏览器里就是「加载成功、只是等不到目标节点」，平台按事件只能报超时。
 * 拿不到页面内容，「被挡住」与「真超时」就分不开——那正是这套系统反复犯的「一个泛码代替具体码」。
 */

/** 平台读口的形状（`platform/desktop/main/window/headlessPageReader.ts` 定稿，结构化对齐，不 import 它）。 */
export type PlatformPageReadInput = Readonly<{
  url: string
  /** 不传：用平台缺省的内存分区 `headless-fetch`（不落盘、不带读者登录态、代理判据只在一处）。 */
  waitFor: Readonly<{ script: string; timeoutMs: number }>
  extractScript?: string
}>

export type PlatformPageReadOutcome =
  | Readonly<{ state: 'ok'; html: string; value: unknown }>
  | Readonly<{
    state: 'failed'
    reason: 'proxy-required' | 'proxy-unavailable' | 'render-timeout' | 'window-failed'
    detail?: string
    /** 只在「页面已加载、但没等到就绪条件」时给；产品靠它把挑战页与真超时分开。 */
    html?: string
  }>

export type PlatformPageRead = (input: PlatformPageReadInput) => Promise<PlatformPageReadOutcome>

export type SquareHotTopicsCollectDeps = Readonly<{
  /** 平台注入的读口；没有就是装配缺口——按 `window-failed` 报，并在日志里可见，不静默。 */
  readPage: PlatformPageRead | undefined
  /** 当前时刻（UTC 规范 ISO）。 */
  now: () => string
  /** 成功一次就往这里写。失败**不写**：旧数据原样留着，由读侧标「上一次成功 · 几点」。 */
  publish: (capture: SquareHotTopicsCapture) => void
  /** 挑战页重试前的等待（默认真等；测试注入成瞬时，避免用例真睡 7 秒）。 */
  wait?: (ms: number) => Promise<void>
}>

export type SquareHotTopicsRunResult =
  | Readonly<{ state: 'captured'; itemCount: number; capturedAt: string }>
  /**
   * `detail` 与 `htmlExcerpt` 是**判据**（Chief 2026-12-06）：两次连续失败都只有 `render-timeout`
   * 一个词，分不清是代理慢、挑战页还是结构变了。页面里没有凭据，摘 200 字符用于排查。
   */
  | Readonly<{ state: 'failed'; reason: SquareHotTopicsFailureReason; detail?: string; htmlExcerpt?: string }>

/**
 * 采**中文站**（用户 2026-12-06 定：产品界面中文优先）。
 *
 * 中文页拿到的是「中文话题名 + N 人讨论中」，与产品原型里「热点」那一列的形状一致；
 * 英文页给的是英文标签与 `N Discussing`。将来若要跟随界面语言，是另一件事——先固定中文，
 * 别在这里读全局语言设置（读页面与读者语言耦合会让同一份数据随开关变名）。
 */
export const SQUARE_HOT_TOPICS_PAGE_URL = 'https://www.binance.com/zh-CN/square/trends'

/**
 * 挑战页确定性重试（Chief 2026-12-07）：AWS WAF 的挑战页在真浏览器里会自己跑 JS 解开并刷新，
 * 只是需要几秒。检测到挑战特征后等 3.5 秒再读一次，最多 2 次；同一默认分区（`headless-fetch`）
 * 里 cookie 会落地，所以重读用同一份 input、不换分区、不新建第二个产品侧窗口。
 */
const CHALLENGE_MAX_RETRIES = 2
const CHALLENGE_RETRY_DELAY_MS = 3_500

/**
 * 热度读数的写法：英文站 `838 Discussing`、旧中文站 `958 人讨论中`、2026-12-24 现行中文站
 * `990,412 次浏览`。等待条件与纯函数共用这一条。
 */
const DISCUSSION_COUNT_PATTERN = '人讨论中|Discussing|次浏览'

/**
 * 行作用域表达式：**就绪判定与取值共用这一段，只留一份**（2026-12-06 与 12-07 两次同一个 bug）。
 *
 * 真实 DOM：话题链接**自身就是一行**——链接文本里含排名、`#话题`、币种、涨跌、读数
 * （旧 `958 人讨论中`，2026-12-24 现行 `990,412 次浏览`）。所以「这一行」= 从链接自身开始、
 * 向上找到的第一个「只含 1 个话题链接」的节点；链接自身满足时就直接用它。
 *
 * 旧版从**父节点**开始找：真实页面的父节点已经是整张列表（10 个链接），一路爬到列表，
 * 于是十行都取到列表/第一行的读数（12-06 全是 838、12-07 全是 1623）。两份脚本各写一套，
 * 就绪那套改对、取值那套没改，才有了第二次——现在只允许这一份，并对它写守卫。
 */
export const SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION = `(anchor) => {
  const hashtagLinkCount = (node) => {
    let count = node.matches('a[href*="/hashtag/"]') ? 1 : 0;
    count += node.querySelectorAll('a[href*="/hashtag/"]').length;
    return count;
  };
  // 优先找「行 wrapper」：从链接上一级开始，第一个只含 1 个话题链接的祖先。
  // 真实页面的币种/涨跌在 wrapper 里（链接的兄弟节点）；链接自身只含排名/话题/讨论数。
  let node = anchor.parentElement;
  for (let depth = 0; depth < 12 && node; depth += 1) {
    if (hashtagLinkCount(node) === 1) return node;
    node = node.parentElement;
  }
  // 没有 wrapper（链接直接挂在列表下）时用链接自身。绝不再退到父节点——
  // 那正是把整张列表当行、十行借第一行读数的 1623 bug。
  return anchor;
}`

/**
 * 等待条件的纯函数版本：`href` 指向话题，且**这一行自己的文本**里出现热度读数
 * （旧文案 `N 人讨论中` / `N Discussing`，2026-12-24 现行中文页 `N 次浏览`）。
 *
 * 2026-12-06 事故：真实 DOM 的链接文本以排名数字开头（`1#话题名BTC+0.37%958 人讨论中`），
 * 旧条件要求「文本以 `#` 开头」，于是每轮都等不满 25 秒。行是不是就绪只看两件事：
 * 链接指向话题、这一行有读数——不看从哪个字开头。用例把真实文本 `1#…` 喂进来必须判真。
 */
export function isSquareHotTopicsRowReady(input: { href: string; rowText: string }): boolean {
  return input.href.includes('/hashtag/') && new RegExp(DISCUSSION_COUNT_PATTERN).test(input.rowText)
}

/** 等什么：榜单行的锚点出现即就绪（表达式，不是函数体）。 */
/**
 * 等什么才算「榜单出来了」：**至少有一行真正的榜单行**——链接指向 `/hashtag/`，
 * 且这一行自己的文本出现现行读数文案 `次浏览`（旧的 `人讨论中` / `Discussing` 也保留）。
 *
 * 不再要求链接文本以 `#` 开头（真实 DOM 是 `1#话题…`，排名数字在前），也不再看整页文本
 * （导航、侧栏、别的区块都可能带讨论数字样，会让条件提前为真）。行作用域与取值脚本同一套：
 * 沿祖先往上找「只含这一个话题链接」的容器。
 */
export const SQUARE_HOT_TOPICS_WAIT_SCRIPT = `(() => {
  const rowOf = ${SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION};
  return Array.from(document.querySelectorAll('a[href*="/hashtag/"]')).some((anchor) => {
    const href = anchor.getAttribute('href') || anchor.href || '';
    if (!href.includes('/hashtag/')) return false;
    const row = rowOf(anchor);
    const rowText = ((row && (row.innerText || row.textContent)) || anchor.textContent || '').replace(/\\s+/g, ' ');
    return new RegExp('${DISCUSSION_COUNT_PATTERN}').test(rowText);
  });
})()`

/**
 * 取什么：把榜单行读成结构化数组（IIFE 表达式）。
 *
 * 每行尽量多拿（币种、涨跌、讨论数），拿不到就不写这个键——「页面没给」与「0」是两件事；
 * 行的完整性由 `classifySquareTrends` 再校验一遍（缺身份的行会被丢掉）。
 */
export const SQUARE_HOT_TOPICS_EXTRACT_SCRIPT = `(() => {
  // 每一行只交**它自己**的两段文本：链接自己的文本、以及「这一行」的文本。
  // 「这一行」只认 SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION 这一份定义（与就绪判定共用）。
  // 不许在取值脚本里另写祖先查找：2026-12-06 全是 838、12-07 全是 1623，都是两份作用域漂了。
  const rowOf = ${SQUARE_HOT_TOPICS_ROW_SCOPE_EXPRESSION};
  // 币种/涨跌不是每行都有，也不是第一行固定有（2026-12-07 实测：十行里只有 rank 3 有）。
  // 它们是行 wrapper 里「一个 div 下两个 data-bn-type=text 子 div」且第二个形如 ±x.xx%，
  // 不靠整行文本猜——文本拼接以后还会变，元素结构更稳定。
  const coinOf = (row) => {
    if (!row) return undefined;
    for (const box of Array.from(row.querySelectorAll('div'))) {
      const texts = Array.from(box.children).filter((child) =>
        child.tagName === 'DIV' && child.getAttribute('data-bn-type') === 'text'
      );
      if (texts.length !== 2) continue;
      const symbol = (texts[0].textContent || '').trim();
      const change = (texts[1].textContent || '').trim();
      if (/^[A-Z]{2,10}$/.test(symbol) && /^[+-]?\\d+(?:\\.\\d+)?%$/.test(change)) return { symbol, change };
    }
    return undefined;
  };
  const seen = new Set();
  const rows = [];
  for (const anchor of Array.from(document.querySelectorAll('a[href*="/hashtag/"]'))) {
    const href = anchor.href || anchor.getAttribute('href') || '';
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const row = rowOf(anchor);
    const coin = coinOf(row);
    rows.push({
      href,
      anchorText: (anchor.textContent || '').trim().slice(0, 200),
      rowText: ((row && row.innerText) || '').replace(/\\s+/g, ' ').slice(0, 400),
      ...(coin === undefined ? {} : { coinSymbol: coin.symbol, coinChange: coin.change })
    });
  }
  return rows;
})()`

export function createSquareHotTopicsCollector(deps: SquareHotTopicsCollectDeps) {
  return {
    async collect(): Promise<SquareHotTopicsRunResult> {
      const readPage = deps.readPage
      if (readPage === undefined) {
        // 装配缺口不是「被挡住」：读口没接上就抓不了，按窗口类报，日志里能看到。
        return { state: 'failed', reason: 'window-failed' }
      }
      const input: PlatformPageReadInput = {
        url: SQUARE_HOT_TOPICS_PAGE_URL,
        waitFor: { script: SQUARE_HOT_TOPICS_WAIT_SCRIPT, timeoutMs: squareHotTopicsPolicy.renderTimeoutMs },
        extractScript: SQUARE_HOT_TOPICS_EXTRACT_SCRIPT
      }
      const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
      const isChallenge = (outcome: PlatformPageReadOutcome): boolean =>
        (outcome.state === 'failed' && outcome.reason === 'render-timeout' && outcome.html !== undefined
          && looksLikeChallengePage({ title: '', bodyText: outcome.html }))
        || (outcome.state === 'ok' && looksLikeChallengePage({ title: '', bodyText: outcome.html }))

      let read: PlatformPageReadOutcome
      try {
        read = await readPage(input)
      } catch {
        // 读口自己抛了：平台侧的加载失败都走 `failed`，能抛出来的只可能是窗口这一层。
        return { state: 'failed', reason: 'window-failed' }
      }

      // 挑战页不是立刻判死：等它自己解开，再读一次。平台每次 readPage 起一个隐藏窗口，但
      // 分区是同一个（不传 partition → `headless-fetch`），WAF cookie 在分区里落地，不换分区。
      let retries = 0
      while (retries < CHALLENGE_MAX_RETRIES && isChallenge(read)) {
        retries += 1
        await wait(CHALLENGE_RETRY_DELAY_MS)
        try {
          read = await readPage(input)
        } catch {
          return { state: 'failed', reason: 'window-failed' }
        }
      }

      if (read.state === 'failed') {
        // 超时且拿到了页面内容：先判是不是挑战页——「被挡住」与「真超时」必须分开。
        if (read.reason === 'render-timeout') {
          if (isChallenge(read)) {
            // 重试后仍是挑战页：detail 带上重试次数，日志里能与「一次就中挑战」区分开。
            return { state: 'failed', reason: 'waf-blocked', detail: `challenge-page-after-${retries}-retries`, ...(read.html === undefined ? {} : { htmlExcerpt: read.html.slice(0, 200) }) }
          }
          // 没有 html 就说明页面根本没交出来（load-timeout / html-unavailable），这与「交了但没到就绪」不是一件事。
          const detail = read.html === undefined ? (read.detail ?? 'html-unavailable') : (read.detail ?? 'wait-timeout')
          return { state: 'failed', reason: 'render-timeout', detail, ...(read.html === undefined ? {} : { htmlExcerpt: read.html.slice(0, 200) }) }
        }
        // 其余三个平台码与我的同名：一一对应，不合并；detail 一并带出去。
        return { state: 'failed', reason: read.reason, ...(read.detail === undefined ? {} : { detail: read.detail }) }
      }

      // 成功：平台保证 `waitFor.script` 已为真之后才取 html/value；行完整性由这里校验。
      if (isChallenge(read)) {
        return { state: 'failed', reason: 'waf-blocked', detail: `challenge-page-after-${retries}-retries` }
      }
      const parsed = classifySquareTrends({ title: '', bodyText: '', rows: read.value, baseUrl: SQUARE_HOT_TOPICS_PAGE_URL })
      if (parsed.state === 'failure') return { state: 'failed', reason: parsed.reason }

      const capturedAt = deps.now()
      deps.publish({ items: parsed.rows, capturedAt, sourcePage: SQUARE_HOT_TOPICS_PAGE_URL })
      return { state: 'captured', itemCount: parsed.rows.length, capturedAt }
    }
  }
}
