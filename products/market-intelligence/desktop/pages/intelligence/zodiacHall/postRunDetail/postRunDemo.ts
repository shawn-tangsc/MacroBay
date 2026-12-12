import type { ChainStep, PostRunDetail, PostRunOutcome, Reading } from './postRunDetailModel'
import { shortOrderId } from '../../../../../contracts/shortOrderId'

/**
 * 抽屉的**演示数据**（用户 2026-12-12 定：开发期先用假数据把样子做出来）。
 *
 * 三条纪律：
 * 1. **只在开发构建里出现**（`import.meta.env.DEV` 为真 + 开关），生产里这段代码进不去；
 * 2. **必须一眼看出是假的**：抽屉顶部固定一行「演示数据」，这是用户明确要的标注；
 * 3. 演示只灌**这一屏**的数据，不写库、不发请求、不影响任何真实记录。
 *
 * 四态都要能看（成功／进行中／失败／数据不全），所以四份数据而不是一份。
 */
export type PostRunDemoState = 'ok' | 'fail' | 'run' | 'partial'

export const POST_RUN_DEMO_STATES: readonly PostRunDemoState[] = ['ok', 'fail', 'run', 'partial']

/** 开发开关的存储键：默认关；只在开发构建里读。 */
export const POST_RUN_DEMO_STORAGE_KEY = 'mi.zodiacHall.postRunDemo'

function recorded<T>(value: T): Readonly<{ state: 'recorded'; value: T }> {
  return { state: 'recorded', value }
}

const CHAIN: readonly ChainStep[] = [
  { n: 1, step: '立卡', text: '渣打机房宕机 6 小时，储户的钱一分没少' },
  { n: 2, step: '事实', text: '宕机从 09:12 到 15:06；BTC 同日 87,040 USD，24h 仅 −0.4%' },
  { n: 3, step: '断', text: '读者以为是「银行出事所以币要跑」，其实是「银行出事，钱更想找不需要银行的地方」' },
  { n: 4, step: '观点', text: '这轮抛压不在银行，在杠杆' },
  { n: 5, step: '预判', text: '同类宕机再来一次，BTC 日内回撤若仍小于 1%，这条线成立' },
  { n: 6, step: '钩子', text: '同一周，三家银行的系统都挂过——只有一家上了热搜' }
]

const READINGS: readonly Reading[] = [
  { metric: 'BTC 现价', value: '87,040', unit: 'USD', at: '14:18 那一刻', source: 'CoinDesk 行情页' },
  { metric: 'BTC 24h 涨跌', value: '−0.4', unit: '%', at: '近 24 小时', source: 'CoinDesk 行情页' }
]

const PREP: PostRunDetail['prep'] = {
  material: recorded('渣打机房宕机 6 小时 · Reuters 2026-12-12 15:20'),
  question: recorded('银行系统出事，钱会往哪跑？'),
  audience: recorded('持币人 · BTC'),
  conduction: recorded('有 · 同日稳定币净流入 +1.2 亿'),
  readings: recorded(READINGS),
  money: recorded('不加仓，等回撤 3% 再接'),
  layout: recorded('开头钩子 · 正文五段'),
  outline: recorded({ chainSteps: CHAIN, beats: { luo: 1, duan: 3, shou: 6 }, segments: {
    title: [0, 22] as const, fact: [23, 140] as const, angle: [141, 214] as const, outlook: [215, 265] as const, hook: [266, 300] as const
  } }),
  candidates: recorded('3 条 · 选第 2 条（「钱更想找不需要银行的地方」）'),
  brief: recorded('观点／论证①②③／大纲／身份／版面 五样齐'),
  args: recorded('① 宕机期间 BTC 未跌｜24h −0.4% ② 稳定币净流入｜链上数据 ③ 杠杆清算集中在合约｜交易所公告'),
  mood: recorded('读者：怕钱被锁 · 笔者：稳'),
  identity: recorded('编辑部主任口吻 · 不喊单')
}

const POST = Object.freeze({
  title: '银行宕机那天，钱没跑',
  text: '早上九点，渣打银行的机房挂了六个小时。储户在门口排队，手机里的余额一动不动。'
    + '同一天，比特币跌了 0.4%。\n\n这不是「币圈没事」，是钱在换地方：它不去更吵的地方，它去不需要银行开门的地方。'
})

function timelineRows(): PostRunDetail['timeline'] {
  return [
    { at: '2026-12-12T06:12:00.000Z', who: '巳蛇', what: '初判版面：开头钩子 · 正文五段', result: '定了', ms: '38s' },
    { at: '2026-12-12T06:18:00.000Z', who: '白鳞', what: '出 3 条候选', result: '3 条', ms: '52s' },
    { at: '2026-12-12T06:21:00.000Z', who: '子鼠', what: '取 BTC 现价与 24h 涨跌', result: '2 个读数', ms: '26s' },
    { at: '2026-12-12T06:24:00.000Z', who: '巳蛇', what: '定观点与大纲六步', result: '第 2 条', ms: '41s' },
    { at: '2026-12-12T06:31:00.000Z', who: '金鳞', what: '写正文', result: '738 字', ms: '2m10s' },
    { at: '2026-12-12T06:35:00.000Z', who: '巳蛇', what: '审稿', result: '过', ms: '33s' }
  ]
}

function deliverOf(state: PostRunDemoState): PostRunDetail['deliver'] {
  if (state === 'run') {
    return { channel: { state: 'missing', missing: 'run' }, at: { state: 'missing', missing: 'run' },
      idem: recorded('v1'), retry: recorded(0), messageId: { state: 'missing', missing: 'run' } }
  }
  if (state === 'partial') {
    return { channel: recorded('telegram'), at: recorded('2026-12-12T06:41:00.000Z'),
      idem: recorded('v1'), retry: recorded(1), messageId: { state: 'missing', missing: 'run' } }
  }
  return { channel: recorded('telegram'), at: recorded('2026-12-12T06:41:00.000Z'),
    idem: recorded('v1'), retry: recorded(1), messageId: recorded('tg-881203') }
}

/** 四态演示数据：同一单、只改结果那几项，方便对比版式。 */
export function demoPostRunDetail(state: PostRunDemoState): PostRunDetail {
  const requestKey = 'demo-post-run-20261212'
  const outcome: PostRunOutcome = state
  const send = state === 'ok' ? 'sent' : state === 'partial' ? 'unconfirmed' : state === 'fail' ? 'failed' : 'none'
  const phone = send === 'sent' ? 'ok' : send === 'unconfirmed' ? 'unconfirmed' : 'none'
  return {
    requestKey,
    shortNo: shortOrderId(requestKey),
    outcome,
    conflict: false,
    send,
    phone,
    post: POST,
    publisherKey: 'zodiac-snake',
    judgment: recorded('宕机卡住了本该进场的钱，这不是恐慌在砸盘'),
    arguments: recorded([
      { n: 1, text: '宕机期间赎回走了 1,120 万美元，钱是被挡住的，不是撤走的', basis: '渣打公告 13:52–14:32' },
      { n: 2, text: '这家托管占全市场约 2.4%，规模不大但时间点卡在失守之后', basis: 'ChainCatcher 13:52' },
      { n: 3, text: '多空比掉到 0.83、资金费率还没转负，空头在赌磨不是赌崩', basis: 'Binance 14:20' }
    ]),
    groupName: recorded('巳蛇·新闻编辑模块'),
    timeline: state === 'run' ? timelineRows().slice(0, 3) : timelineRows(),
    prep: PREP,
    products: {
      review: state === 'fail'
        ? recorded({ passed: false, conclusion: '③ 那一段的依据不在读数里，补一条' })
        : recorded({ passed: true, conclusion: null }),
      reviewRounds: recorded(state === 'fail' ? 2 : 0),
      quotes: { state: 'missing', missing: 'field' },
      premises: recorded('初判：宕机卡在失守之后，值得写'),
      choice: recorded('选第 ② 条：只有它能落到一个具体时刻上'),
      reviewOriginal: recorded(state === 'fail' ? '改了两轮仍没过：观点与论证对不上' : '一次过，7 个数字都对上出处')
    },
    collab: { group: recorded('巳蛇·新闻编辑模块'), members: recorded('巳蛇／白鳞／子鼠／金鳞'),
      handover: recorded('金鳞交正文 → 巳蛇审 → 巳蛇发') },
    deliver: deliverOf(state),
    failure: state === 'fail'
      ? { code: { state: 'missing', missing: 'field' }, group: recorded('巳蛇·新闻编辑模块'),
        step: recorded('审稿'), last: recorded('审稿不过：③ 那一段的依据不在读数里') }
      : null
  }
}

/**
 * 演示开关：只有开发构建认。生产构建里 `import.meta.env.DEV` 为假，这段直接返回 null，
 * 假数据一个字节也不会进界面（用户 2026-12-12：生产里假数据绝不许出现）。
 */
export function postRunDemoState(search?: string | null, storage?: Pick<Storage, 'getItem'> | null): PostRunDemoState | null {
  const env = (import.meta as { env?: { DEV?: boolean } }).env
  if (env?.DEV !== true) return null
  const fromQuery = new URLSearchParams(search ?? '').get('state')
  const stored = storage?.getItem(POST_RUN_DEMO_STORAGE_KEY) ?? null
  const value = fromQuery ?? stored
  // 默认走真实数据（用户 2026-12-12：屏幕上没有「演示数据」标注，一眼看不出真假就必须默认真）；
  // 只有显式给了 ?state=ok|run|fail|partial 或存储键才进演示态。
  if (value === null || value === 'real') return null
  return (POST_RUN_DEMO_STATES as readonly string[]).includes(value) ? value as PostRunDemoState : null
}
