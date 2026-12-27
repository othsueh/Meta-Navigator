import { deepCollect, parseJsonLines } from "./json-utils.js";

/**
 * X 首頁不內嵌 feed 資料，全部走 GraphQL XHR：
 *   https://x.com/i/api/graphql/{queryId}/{operationName}
 * queryId 每次部署都會變，所以只認 operationName：
 *   - 「為你推薦」分頁 → HomeTimeline
 *   - 「正在跟隨」分頁 → HomeLatestTimeline（新版叫 HomeLatestTimelineQuery）
 *
 * 貼文在 data.home.home_timeline_urt.instructions[].entries[] 裡，可能是單篇
 * （content.itemContent）或對話模組（content.items[].item.itemContent）。
 * 兩者的 itemContent 都標記為 TimelineTweet，所以不硬記外層路徑，直接深度收集。
 *
 * 欄位有兩種格式，都支援：
 *   - 新版（2026-12 實機確認）：標記在 __typename；內文與時間在 details、讚數在
 *     counts、連結在 url_entities、媒體在 media_entities2、引用在 quoted_tweet_results、
 *     轉推在 legacy.retweeted_status_results
 *   - 舊版：標記在 itemType；上述欄位都在 legacy
 * X 改版時用 npm run probe:x 檢查這些特徵。
 */
export const X_FOR_YOU_OPERATION = "HomeTimeline";
export const X_FOLLOWING_OPERATION = "HomeLatestTimeline";

type Obj = Record<string, unknown>;

export interface RawXPost {
  id: string; // 用 rest_id 字串，數字會掉精度
  username: string;
  name: string | null;
  text: string;
  createdAt: string; // Date.parse 可解析的字串
  likeCount: number;
  hasMedia: boolean;
  repostedBy: string | null;
}

function asObj(value: unknown): Obj | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Obj)
    : undefined;
}

/** 沿著 key 往下走，任何一層不是物件就回 undefined */
function dig(node: unknown, ...keys: string[]): unknown {
  let current: unknown = node;
  for (const key of keys) current = asObj(current)?.[key];
  return current;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** 有觀看限制的貼文會多包一層 TweetWithVisibilityResults；已刪除的沒有內容欄位 */
function unwrapTweet(result: unknown): Obj | undefined {
  const tweet = asObj(dig(result, "tweet")) ?? asObj(result);
  return asObj(tweet?.details) ?? asObj(tweet?.legacy) ? tweet : undefined;
}

function parseAuthor(tweet: Obj): { username: string; name: string | null } | undefined {
  const user = dig(tweet, "core", "user_results", "result");
  // 帳號名稱在 core，舊版 payload 則在 legacy
  const username =
    str(dig(user, "core", "screen_name")) ??
    str(dig(user, "legacy", "screen_name"));
  if (!username) return undefined;
  const name =
    str(dig(user, "core", "name")) ?? str(dig(user, "legacy", "name"));
  return { username, name: name ?? null };
}

/** t.co 短網址換回原網址、拿掉指向自身媒體的短網址、還原 HTML entity */
function cleanText(text: string, urls: unknown, media: unknown): string {
  let out = text;
  for (const entity of Array.isArray(urls) ? urls : []) {
    const short = str(dig(entity, "url"));
    const full = str(dig(entity, "expanded_url"));
    if (short && full) out = out.replaceAll(short, () => full);
  }
  for (const entity of Array.isArray(media) ? media : []) {
    const short = str(dig(entity, "url"));
    if (short) out = out.replaceAll(short, "");
  }
  return out
    // 新版的媒體沒附短網址；結尾還沒換回原網址的，就是指向自身媒體或引用貼文
    .replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();
}

function parseMedia(tweet: Obj): unknown {
  return tweet.media_entities2 ?? dig(tweet, "legacy", "entities", "media");
}

function parseCreatedAt(tweet: Obj): string {
  const ms = dig(tweet, "details", "created_at_ms");
  return typeof ms === "number"
    ? new Date(ms).toISOString()
    : (str(dig(tweet, "legacy", "created_at")) ?? "");
}

function parseText(tweet: Obj): string {
  const legacy = tweet.legacy;
  const media = parseMedia(tweet);

  // 長文的 full_text 會被截斷，完整內容在 note_tweet
  const note = dig(tweet, "note_tweet", "note_tweet_results", "result");
  const noteText = str(dig(note, "text"));
  const text = noteText
    ? cleanText(noteText, dig(note, "entity_set", "urls"), media)
    : cleanText(
        str(dig(tweet, "details", "full_text")) ??
          str(dig(legacy, "full_text")) ??
          "",
        tweet.url_entities ?? dig(legacy, "entities", "urls"),
        media,
      );

  // Article 貼文的內文只有一條連結，補上標題與預覽
  const article = dig(tweet, "article", "article_results", "result");
  return [text, str(dig(article, "title")), str(dig(article, "preview_text"))]
    .filter(Boolean)
    .join("\n");
}

function parseTweet(result: unknown): RawXPost | undefined {
  const outer = unwrapTweet(result);
  if (!outer) return undefined;

  // 轉推：內容、作者、讚數一律取原貼文，只記下是誰轉的
  const original = unwrapTweet(
    dig(outer, "legacy", "retweeted_status_results", "result") ??
      dig(outer, "legacy", "retweeted_status_result", "result"),
  );
  const tweet = original ?? outer;

  // 回覆不收（轉推他人的回覆則保留，那是刻意分享的內容）
  const isReply =
    asObj(outer.reply_to_results) ??
    str(dig(outer, "legacy", "in_reply_to_status_id_str"));
  if (!original && isReply) return undefined;

  const id = str(tweet.rest_id);
  const author = parseAuthor(tweet);
  if (!id || !author) return undefined;

  let text = parseText(tweet);
  const quoted = unwrapTweet(
    dig(tweet, "quoted_tweet_results", "result") ??
      dig(tweet, "quoted_status_result", "result"),
  );
  const quotedAuthor = quoted && parseAuthor(quoted);
  if (quoted && quotedAuthor) {
    text = `${text}\n［引用 @${quotedAuthor.username}］${parseText(quoted)}`.trim();
  }

  const likes =
    dig(tweet, "counts", "favorite_count") ??
    dig(tweet, "legacy", "favorite_count");
  const media = parseMedia(tweet);
  return {
    id,
    ...author,
    text,
    createdAt: parseCreatedAt(tweet),
    likeCount: typeof likes === "number" ? likes : 0,
    hasMedia: Array.isArray(media) && media.length > 0,
    repostedBy: original ? (parseAuthor(outer)?.username ?? null) : null,
  };
}

/** 解析首頁時間軸回應；廣告（帶 promotedMetadata）與回覆在這裡濾掉 */
export function parseXTimelineText(text: string): RawXPost[] {
  const items = parseJsonLines(text).flatMap((doc) =>
    deepCollect(
      doc,
      (obj) =>
        (obj.__typename === "TimelineTweet" ||
          obj.itemType === "TimelineTweet") &&
        "tweet_results" in obj,
    ),
  );
  return items
    .filter((item) => !item.promotedMetadata)
    .map((item) => parseTweet(dig(item, "tweet_results", "result")))
    .filter((post) => post !== undefined);
}
