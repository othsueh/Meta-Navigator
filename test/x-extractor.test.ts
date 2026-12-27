/** 合成 payload（沒有真實貼文），結構照 src/extractors/x.ts 檔頭的說明 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseXTimelineText } from "../src/extractors/x.js";

type Obj = Record<string, unknown>;

function tweet(id: string, user: string, legacy: Obj = {}, extra: Obj = {}): Obj {
  return {
    __typename: "Tweet",
    rest_id: id,
    core: {
      user_results: {
        result: { core: { screen_name: user, name: user.toUpperCase() } },
      },
    },
    legacy: {
      created_at: "Sat Dec 26 01:02:03 +0000 2026",
      favorite_count: 7,
      full_text: `text ${id}`,
      ...legacy,
    },
    ...extra,
  };
}

const item = (result: Obj, extra: Obj = {}) => ({
  itemType: "TimelineTweet",
  tweet_results: { result },
  ...extra,
});

function parse(...items: Obj[]) {
  return parseXTimelineText(
    JSON.stringify({
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: items.map((itemContent) => ({
                  content: { itemContent },
                })),
              },
            ],
          },
        },
      },
    }),
  );
}

test("一般貼文", () => {
  assert.deepEqual(parse(item(tweet("1", "amy"))), [
    {
      id: "1",
      username: "amy",
      name: "AMY",
      text: "text 1",
      createdAt: "Sat Dec 26 01:02:03 +0000 2026",
      likeCount: 7,
      hasMedia: false,
      repostedBy: null,
    },
  ]);
});

test("濾掉廣告、回覆、已刪除的貼文", () => {
  const posts = parse(
    item(tweet("1", "ad"), { promotedMetadata: {} }),
    item(tweet("2", "amy", { in_reply_to_status_id_str: "9" })),
    item({ __typename: "TweetTombstone" }),
    { itemType: "TimelineTweet", tweet_results: {} },
    item(tweet("3", "bob")),
  );
  assert.deepEqual(
    posts.map((p) => p.id),
    ["3"],
  );
});

test("轉推以原作者呈現並記下轉推者", () => {
  const original = tweet("1", "origin", { full_text: "完整內容" });
  const [post] = parse(
    item(
      tweet("2", "amy", {
        full_text: "RT @origin: 完整…",
        retweeted_status_result: { result: original },
      }),
    ),
  );
  assert.equal(post.id, "1");
  assert.equal(post.username, "origin");
  assert.equal(post.text, "完整內容");
  assert.equal(post.repostedBy, "amy");
});

test("對話模組與 TweetWithVisibilityResults", () => {
  const body = JSON.stringify({
    content: {
      entryType: "TimelineTimelineModule",
      items: [
        {
          item: {
            itemContent: item({
              __typename: "TweetWithVisibilityResults",
              tweet: tweet("1", "amy"),
            }),
          },
        },
      ],
    },
  });
  assert.equal(parseXTimelineText(body)[0].id, "1");
});

test("長文、短網址、媒體連結、HTML entity、引用", () => {
  const [long, linked] = parse(
    item(
      tweet(
        "1",
        "amy",
        { full_text: "被截斷…" },
        { note_tweet: { note_tweet_results: { result: { text: "完整長文" } } } },
      ),
    ),
    item(
      tweet(
        "2",
        "bob",
        {
          full_text: "A &amp; B https://t.co/aaa https://t.co/bbb",
          entities: {
            urls: [
              { url: "https://t.co/aaa", expanded_url: "https://example.com/$&" },
            ],
            media: [{ url: "https://t.co/bbb" }],
          },
        },
        { quoted_status_result: { result: tweet("3", "carol") } },
      ),
    ),
  );
  assert.equal(long.text, "完整長文");
  assert.equal(
    linked.text,
    "A & B https://example.com/$&\n［引用 @carol］text 3",
  );
  assert.equal(linked.hasMedia, true);
});

test("舊版 payload 的帳號名稱在 legacy", () => {
  const old = tweet("1", "x");
  old.core = {
    user_results: { result: { legacy: { screen_name: "old", name: "Old" } } },
  };
  assert.equal(parse(item(old))[0].username, "old");
});

test("非 JSON 內容回空陣列", () => {
  assert.deepEqual(parseXTimelineText("Rate limit exceeded"), []);
});
