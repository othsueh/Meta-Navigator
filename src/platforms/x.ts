import type { Page } from "playwright";
import { PLATFORM_URLS } from "../config.js";
import { closeBrowser, hasSession } from "../browser/session.js";
import {
  parseXTimelineText,
  X_FOLLOWING_OPERATION,
  X_FOR_YOU_OPERATION,
  type RawXPost,
} from "../extractors/x.js";
import { collectFeed } from "./feed-collector.js";
import type { FeedPost } from "./types.js";

export type XTab = "following" | "for_you";

// 首頁分頁的固定順序（後面接的是釘選的列表）。用位置而不是文字，
// 因為文字跟著帳號的語言設定走
const X_TABS: Record<XTab, { index: number; operation: string }> = {
  for_you: { index: 0, operation: X_FOR_YOU_OPERATION },
  following: { index: 1, operation: X_FOLLOWING_OPERATION },
};

export const X_TAB_SELECTOR = 'main [role="tablist"] [role="tab"]';

function toFeedPost(raw: RawXPost): FeedPost {
  const time = Date.parse(raw.createdAt);
  return {
    platform: "x",
    author: raw.name ? `${raw.username}（${raw.name}）` : raw.username,
    text: raw.text || (raw.hasMedia ? "（純圖片/影片貼文，無文字）" : ""),
    timestamp: Number.isNaN(time) ? undefined : new Date(time).toISOString(),
    likes: raw.likeCount,
    url: `https://x.com/${raw.username}/status/${raw.id}`,
    ...(raw.repostedBy ? { repostedBy: raw.repostedBy } : {}),
  };
}

async function selectTab(page: Page, index: number): Promise<void> {
  const tab = page
    .locator(X_TAB_SELECTOR)
    .nth(index);
  await tab.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {
    throw new Error(
      "找不到 X 首頁的分頁列——登入 session 可能已失效（請重新登入），" +
        "或 X 改版了，請檢查 src/platforms/x.ts",
    );
  });
  // X 會記住上次的分頁；已選取時再點會打開排序選單，所以跳過
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

/**
 * 讀取 X 首頁動態牆，預設是「正在跟隨」分頁；廣告與回覆已濾掉。
 * X 對無視窗的瀏覽器一律回 403，所以開有視窗的，讀完就關掉。
 */
export async function getXFeed(
  count: number,
  tab: XTab = "following",
): Promise<FeedPost[]> {
  try {
    return await readXFeed(count, tab);
  } finally {
    await closeBrowser();
  }
}

async function readXFeed(
  count: number,
  tab: XTab,
): Promise<FeedPost[]> {
  if (!(await hasSession("x", { headed: true }))) {
    throw new Error(
      "X 未登入。請執行 `npm run login`，或呼叫 open_login 工具手動登入。",
    );
  }

  const { index, operation } = X_TABS[tab];
  const posts = await collectFeed(
    {
      url: PLATFORM_URLS.x,
      matchesPagination: (name) =>
        name === operation || name === `${operation}Query`,
      parseBody: parseXTimelineText,
      isFeedScript: () => false, // X 不內嵌 feed 資料
      keyOf: (p) => p.id,
      headed: true,
      afterNavigate: (page) => selectTab(page, index),
    },
    count,
  );

  if (posts.length === 0) {
    throw new Error(
      "抓不到任何 X 動態——可能是登入 session 失效、暫時被限流，或 X 改版了。" +
        "請執行 `npm run probe:x` 檢查，再對照 src/extractors/x.ts",
    );
  }
  return posts.map(toFeedPost);
}
