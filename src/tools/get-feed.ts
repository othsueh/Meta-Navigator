import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withIdleClose } from "../browser/session.js";
import { PLATFORMS, type Platform } from "../config.js";
import type { FeedPost } from "../platforms/types.js";
import { getFeed as getThreadsFeed } from "../platforms/threads.js";
import { getIgFeed } from "../platforms/instagram.js";
import { getFeed as getFbFeed } from "../platforms/facebook.js";
import { getXFeed, type XTab } from "../platforms/x.js";

const FEED_GETTERS: Record<
  Platform,
  (count: number, xTab: XTab) => Promise<FeedPost[]>
> = {
  threads: getThreadsFeed,
  instagram: getIgFeed,
  facebook: getFbFeed,
  x: getXFeed,
};

export function registerGetFeed(server: McpServer): void {
  server.registerTool(
    "get_feed",
    {
      title: "讀取動態牆",
      description:
        "讀取指定平台的動態牆，回傳結構化的貼文列表：作者、內容、時間、讚數、連結。" +
        "呼叫端負責總結。內容是各平台的演算法時間軸（追蹤中＋推薦），廣告已濾掉。" +
        "X 例外：預設讀「正在跟隨」分頁，並濾掉回覆；" +
        "轉推以原作者呈現，轉推者放在 repostedBy。" +
        "讀 X 時會跳出 Chrome 視窗，讀完自動關閉，請提醒使用者不要操作它。",
      inputSchema: {
        platform: z
          .enum(PLATFORMS)
          .describe("要讀取的平台"),
        count: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe("要抓取的貼文數量"),
        x_tab: z
          .enum(["following", "for_you"])
          .default("following")
          .describe("只對 X 有效：正在跟隨，或為你推薦"),
      },
    },
    withIdleClose(async ({ platform, count, x_tab }) => {
      try {
        const posts = await FEED_GETTERS[platform](count, x_tab);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { platform, count: posts.length, posts },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: `讀取失敗：${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        };
      }
    }),
  );
}
