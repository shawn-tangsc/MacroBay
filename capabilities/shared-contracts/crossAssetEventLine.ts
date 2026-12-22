/**
 * 图上一条事件线的纯形状（market-watch 画线、event-watch 日历页选记录对象共用）。
 * 这里只有类型，不含任何合并/去重/绘制口径。
 */
export type CrossAssetEventLineSource = Readonly<{
  eventKey: string
  titleKey: string
  /**
   * 这条事件的规范指标码（`US.CPI.NSA.YOY`），透传自日历契约的 `eventNameKey`。
   *
   * 名字带认**发布族**只认这个码或已注册发布键，不认措辞：措辞一改（「平均时薪（月率）」多了个全角
   * 括号）就会换一个身份，族也就散了。没有身份的行（讲话、旧源未登记）不带这一格。
   */
  eventNameKey?: string
  /** Already resolved to the reader's language: this module never sees the calendar's own vocabulary. */
  title: string
  countryCode: string | null
  /** 期权到期没有重要性等级（日历那一列是空的），所以这里多一个 `unrated`，不假造一个档。 */
  importance: 'high' | 'medium' | 'low' | 'unrated'
  eventType: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  lifecycleState: 'scheduled' | 'released' | 'cancelled'
  /** When to draw it: the release instant once published, the scheduled one while it is still ahead. */
  atMs: number
  /** 期权到期是规则生成的，不靠重要性进来（见文件头那段）。 */
  kind?: 'expiry'
  source: 'official' | 'market'
}>

export type CrossAssetEventLineEvent = Readonly<{
  eventKey: string
  title: string
  /** 同 `CrossAssetEventLineSource.eventNameKey`：透传，供读侧再认族时用，不改任何去重。 */
  eventNameKey?: string
  countryCode: string | null
  eventType: CrossAssetEventLineSource['eventType']
  lifecycleState: CrossAssetEventLineSource['lifecycleState']
  /**
   * 这条来自哪条路线。行内事件带着它，页面才能选"官方那份"作为记录对象（设计 140 §3.2）——
   * 此前它只存在于归并的输入类型上，行本身丢了它，页面就只能按标题顺序挑。
   */
  source: CrossAssetEventLineSource['source']
}>

export type CrossAssetEventLine = Readonly<{
  atMs: number
  events: readonly CrossAssetEventLineEvent[]
  /** True once any event in this line has been published: drawn solid, otherwise dashed. */
  published: boolean
  /**
   * 屏幕上那个名字。
   *
   * 同一分钟、同一发布族的 ≥2 条测度只出一个**族名**（用户 2026-12-04），不带条数；其余照旧各自列名。
   * 族名只活在这一格：`events` 仍是各是各的一条，发布身份一个字都没动。
   */
  label: string
  /**
   * 这一分钟里的**全部**测度名（按标题序）。
   *
   * 合并以后那几条在带上没有入口了，读屏名要还能说出「这一刻发布了哪几项」——所以带上不显示条数，
   * 但这个名单必须留着（产品 §3.2）。
   */
  memberTitles: readonly string[]
  /** How many provider reports this line stands for, so a merged event can say it came from both. */
  sources: number
  /**
   * 这条线是哪一类（用户 2026-11-27 要按类分色）：`expiry` = 期权到期，缺省 = 数据发布。
   *
   * 只带两类是刻意的：图的竖线本来就只画「美国高重要数据发布」与「期权到期」两种，多造一个
   * 只有一条实例的枚举，读者也分不出第三种。
   */
  kind?: 'expiry'
  /**
   * 这一分钟里 provider 的发布**没能**与官方那条建立身份（映射缺失或歧义），两条因此都保留。
   *
   * 是读者可见的痕迹，不是内部标志：两个名字同时出现在一条线上时，读者要能看到"没确认是同一件事"，
   * 而不是自己猜为什么同一次发布有两个名字（设计 145 §8 B）。
   */
  identityUnconfirmed: boolean
}>
