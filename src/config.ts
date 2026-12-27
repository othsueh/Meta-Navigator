import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// src/ 與 dist/ 都在專案根目錄下一層，所以往上一層就是專案根目錄
export const PROJECT_ROOT = path.resolve(__dirname, "..");

// Playwright persistent context 的 userDataDir，登入 session 存在這裡
// （舊版用 Chrome for Testing 的 browser-profile/，一般 Chrome 讀不到裡面的 cookie，所以分開放）
export const BROWSER_PROFILE_DIR = path.join(PROJECT_ROOT, "browser-profile-chrome");

// 用電腦上安裝的一般版 Google Chrome，不用 Playwright 自帶的 Chrome for Testing。
// 登入視窗與背景瀏覽器要用同一個，profile 的版本與 cookie 才會一致。
export const BROWSER_CHANNEL = "chrome";

export const META_PLATFORMS = ["instagram", "threads", "facebook"] as const;
export const PLATFORMS = [...META_PLATFORMS, "x"] as const;

/** 支援全部工具（feed／搜尋／個人頁／收藏）的平台；X 目前只有 feed */
export type MetaPlatform = (typeof META_PLATFORMS)[number];
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_URLS: Record<Platform, string> = {
  instagram: "https://www.instagram.com/",
  threads: "https://www.threads.com/",
  facebook: "https://www.facebook.com/",
  x: "https://x.com/home",
};

// 各平台登入後一定會存在的 session cookie。
// 比 DOM heuristic 可靠得多，而且不需要實際載入頁面。
export const SESSION_COOKIES: Record<Platform, string> = {
  instagram: "sessionid",
  threads: "sessionid",
  facebook: "c_user",
  x: "auth_token",
};

// 頻率保險絲：避免 agent 失控輪詢觸發平台風控
export const MIN_ACTION_INTERVAL_MS = 5_000; // 兩次瀏覽器操作之間的最小間隔
export const MAX_ACTIONS_PER_HOUR = 60; // 每小時操作上限

// 背景瀏覽器閒置多久後自動關閉，釋放記憶體與 browser-profile-chrome 的鎖
export const BROWSER_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

// 頁面載入後的緩衝時間，讓動態內容有機會 render
export const PAGE_SETTLE_MS = 3_000;
