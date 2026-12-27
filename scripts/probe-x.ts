/**
 * 開發用：X 抓不到資料時，檢查首頁實際打了哪些 GraphQL、parser 認得幾篇。
 * 只印查詢名稱、狀態碼、大小與篇數，不印也不存貼文內容。
 * 執行方式：npm run probe:x
 */
import {
  closeBrowser,
  hasSession,
  navigateAndSettle,
  preparePage,
} from "../src/browser/session.js";
import { PLATFORM_URLS } from "../src/config.js";
import { parseXTimelineText } from "../src/extractors/x.js";
import { getFriendlyName } from "../src/platforms/feed-collector.js";
import { X_TAB_SELECTOR } from "../src/platforms/x.js";

console.log(`登入 cookie：${(await hasSession("x", { headed: true })) ? "有" : "沒有"}`);

const page = await preparePage({ headed: true });
page.on("response", async (res) => {
  if (!res.url().includes("/graphql/")) return;
  const body = await res.text().catch(() => "");
  console.log(
    `${getFriendlyName(res)} | HTTP ${res.status()} | ${Math.round(body.length / 1024)} KB | 解析出 ${parseXTimelineText(body).length} 篇`,
  );
});

try {
  await navigateAndSettle(page, PLATFORM_URLS.x);
  await page.waitForTimeout(5_000);
  console.log(`\n停在：${new URL(page.url()).pathname}`);

  const tabs = page.locator(X_TAB_SELECTOR);
  for (const tab of await tabs.all()) {
    console.log(
      `分頁：${await tab.innerText()}（選取：${await tab.getAttribute("aria-selected")}）`,
    );
  }
  if ((await tabs.count()) > 1) {
    const following = tabs.nth(1);
    if ((await following.getAttribute("aria-selected")) !== "true") {
      console.log("\n切到第二個分頁…");
      await following.click();
      await page.waitForTimeout(5_000);
    }
  }
} finally {
  await closeBrowser();
}
