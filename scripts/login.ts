/**
 * 手動登入用的 script：用一般的 Google Chrome 開啟所有平台，
 * 登入完成後按 Enter（或直接結束該 Chrome），session 會存進 browser-profile-chrome/。
 *
 * 執行方式：npm run login
 */
import readline from "node:readline";
import {
  closeBrowser,
  hasSession,
  openLoginWindow,
} from "../src/browser/session.js";
import { PLATFORMS, PLATFORM_URLS } from "../src/config.js";

const chrome = await openLoginWindow(Object.values(PLATFORM_URLS));

console.log("已用 Google Chrome 開啟所有平台（專案專用的 profile，不影響你平常的 Chrome）。");
console.log("請在該視窗中登入要使用的平台（含兩步驟驗證）。\n");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
await new Promise<void>((resolve) => {
  chrome.once("exit", () => resolve());
  rl.question("登入完成後按 Enter…", () => resolve());
});
rl.close();

console.log("\n正在儲存並檢查登入狀態…");
for (const platform of PLATFORMS) {
  console.log(
    `${platform}: ${(await hasSession(platform)) ? "✅ 已登入" : "❌ 未登入"}`,
  );
}
await closeBrowser();
