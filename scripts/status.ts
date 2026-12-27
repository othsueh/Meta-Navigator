/**
 * 檢查所有平台的登入狀態（讀 profile 裡的 session cookies）。
 * 執行方式：npm run status
 */
import { closeBrowser, hasSession } from "../src/browser/session.js";
import { PLATFORMS } from "../src/config.js";

for (const platform of PLATFORMS) {
  console.log(
    `${platform}: ${(await hasSession(platform)) ? "✅ 已登入" : "❌ 未登入"}`,
  );
}

await closeBrowser();
