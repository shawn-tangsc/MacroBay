/**
 * 新闻舆情库的表与索引 SQL（2026-12-13 从 `newsSentimentStore.ts` 抽出）。
 *
 * 抽出的原因只有一个：store 已顶在体积基线上（500 行），而「无 id 取素材」要在同一个 store 上
 * 加一个按标题+发布时间定位的只读查询。SQL 是数据，搬出来不改变任何行为；表名、列名、索引名
 * 一个字没动——凡是读这张表的地方仍然只认这一份。
 */

export const CREATE_TABLES_SQL = `
  create table if not exists news_document (
    item_id text primary key,
    source_id text not null,
    url text not null,
    fetched_at text not null,
    body_text text,
    body_chars integer not null,
    body_source text,
    body_attempts integer,
    extract_path text,
    state text not null check (state in ('available','too-short','failed')),
    failure_code text
  );
  create table if not exists news_sentiment (
    item_id text not null,
    source_id text not null,
    published_at text not null,
    scored_at text not null,
    polarity text not null check (polarity in ('bullish','bearish','neutral','mixed')),
    strength integer check (strength between 1 and 5),
    confidence integer not null check (confidence between 0 and 100),
    symbols_json text not null,
    reason_code text not null,
    evidence_quote text,
    engine text not null check (engine in ('model','rules')),
    model_ref text,
    prompt_version text,
    rule_id text,
    caveats_json text not null,
    entities_json text not null default '[]',
    story_key text,
    why_text text,
    event_kind text,
    title text,
    source_trust text,
    title_zh text,
    confidence_missing integer not null default 0,
    scored_language text,
    reason_text text,
    reason_state text,
    title_translation_state text,
    fact_text text,
    fact_quotes_json text,
    fact_quotes_unverified_json text,
    fact_names_unverified_json text,
    fact_state text,
    audience_tag text,
    audience_raw text,
    deep_read text,
    deep_read_reason text,
    strength_reason text,
    scoring_json text,
    primary key (item_id, scored_at)
  );
  /*
   * 退役（2026-12-06，用户定：舆情的标题翻译与正文翻译都不做了，读者直接看原文）：
   * news_body_translation 表保留、不 drop、旧数据不删，只停止读写。
   * 它做的是「把舆情正文/标题翻成界面语言并缓存」；现在界面直接显示原文，这条职责没有承接方。
   * 留着表是为了让历史行原样可查（回滚或人工核对），代码里不再有它的读口与写口；
   * 读者点「重新抓取所有正文」也不会再清它。
   */
  create table if not exists news_body_translation (
    item_id text primary key,
    body_hash text not null,
    target_locale text not null,
    state text not null check (state in ('translated','failed')),
    title_text text,
    body_text text,
    provider_id text,
    model_id text,
    error_code text,
    translated_at text not null
  );
`

/** 旧版的 `news_sentiment` 没有 `story_key`，所以这一步必须在列补齐之后跑。 */
export const CREATE_INDEXES_SQL = `
  create index if not exists idx_news_sentiment_published on news_sentiment(published_at);
  create index if not exists idx_news_sentiment_story on news_sentiment(story_key, published_at);
  create index if not exists idx_news_sentiment_source_published on news_sentiment(source_id, published_at);
`
