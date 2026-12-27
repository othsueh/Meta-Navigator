import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PLATFORMS, PLATFORM_URLS } from "../config.js";
import { openLoginWindow, withIdleClose } from "../browser/session.js";

export function registerOpenLogin(server: McpServer): void {
  server.registerTool(
    "open_login",
    {
      title: "開啟登入視窗",
      description:
        "用 Google Chrome 開啟視窗到指定平台，讓使用者手動登入。" +
        "登入狀態會存在 persistent profile 裡，之後的工具呼叫都會沿用。" +
        "使用者說登入完成之前不要呼叫其他工具，下一次工具呼叫會自動關閉登入視窗。",
      inputSchema: {
        platform: z
          .enum(PLATFORMS)
          .describe("要登入的平台"),
      },
    },
    withIdleClose(async ({ platform }) => {
      await openLoginWindow([PLATFORM_URLS[platform]]);
      return {
        content: [
          {
            type: "text",
            text:
              `已開啟 ${platform} 的瀏覽器視窗，請使用者在該視窗中手動完成登入` +
              `（包含兩步驟驗證）。等使用者說完成後再呼叫 check_login 確認。`,
          },
        ],
      };
    }),
  );
}
