import type { ChildProcess } from "node:child_process";
import { chromium, type BrowserContext, type Page } from "playwright";
import {
  BROWSER_CHANNEL,
  BROWSER_IDLE_TIMEOUT_MS,
  BROWSER_PROFILE_DIR,
  MIN_ACTION_INTERVAL_MS,
  MAX_ACTIONS_PER_HOUR,
  PAGE_SETTLE_MS,
  PLATFORM_URLS,
  SESSION_COOKIES,
  type Platform,
} from "../config.js";
import { launchLoginChrome, quitChrome } from "./chrome.js";

let context: BrowserContext | null = null;
let contextIsHeaded = false;
let loginChrome: ChildProcess | null = null;

// 開關瀏覽器一律排隊執行：同一個 userDataDir 不能同時開兩個 context，
// 並行的呼叫也不能在關閉途中拿到正要消失的 context
let lifecycle: Promise<unknown> = Promise.resolve();

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = lifecycle.then(fn);
  lifecycle = run.catch(() => {});
  return run;
}

let activeOperations = 0;
// 工具一次只跑一個：大家共用同一個分頁，而且切換有無視窗時會重開瀏覽器
let operationQueue: Promise<unknown> = Promise.resolve();
let idleTimer: NodeJS.Timeout | undefined;

const actionTimestamps: number[] = [];

/**
 * 頻率保險絲：兩次操作間隔至少 MIN_ACTION_INTERVAL_MS，
 * 且滾動一小時內不超過 MAX_ACTIONS_PER_HOUR 次。
 * 超過小時上限時直接丟錯誤（而不是排隊等待），讓 agent 知道該停手。
 */
async function throttle(): Promise<void> {
  const now = Date.now();

  const oneHourAgo = now - 60 * 60 * 1000;
  while (actionTimestamps.length > 0 && actionTimestamps[0] < oneHourAgo) {
    actionTimestamps.shift();
  }
  if (actionTimestamps.length >= MAX_ACTIONS_PER_HOUR) {
    throw new Error(
      `已達每小時 ${MAX_ACTIONS_PER_HOUR} 次操作上限，為了帳號安全請稍後再試`,
    );
  }

  const last = actionTimestamps[actionTimestamps.length - 1];
  if (last !== undefined) {
    const wait = last + MIN_ACTION_INTERVAL_MS - now;
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  actionTimestamps.push(Date.now());
}

/**
 * 取得（或建立）persistent browser context。
 * 同一個 userDataDir 同時只能被一個瀏覽器使用，登入視窗還開著的話會先關掉。
 * headed 為 true 時一定開有視窗的瀏覽器；沒指定就沿用已開的，沒有才開背景的。
 */
export function getContext(
  opts: { headed?: boolean } = {},
): Promise<BrowserContext> {
  const headed = opts.headed ?? false;

  return serialize(async () => {
    await closeLoginWindow();
    if (context && headed && !contextIsHeaded) {
      await context.close();
      context = null;
    }

    if (!context) {
      const opened = await chromium.launchPersistentContext(
        BROWSER_PROFILE_DIR,
        {
          channel: BROWSER_CHANNEL,
          headless: !headed,
          viewport: { width: 1280, height: 900 },
          locale: "zh-TW",
        },
      );
      context = opened;
      contextIsHeaded = headed;
      opened.on("close", () => {
        if (context === opened) context = null;
      });
    }

    return context;
  });
}

async function closeLoginWindow(): Promise<void> {
  if (!loginChrome) return;
  await quitChrome(loginChrome);
  loginChrome = null;
}

/** 開一般的 Chrome 視窗讓使用者手動登入，session 存進同一個 profile */
export function openLoginWindow(urls: string[]): Promise<ChildProcess> {
  return serialize(async () => {
    await closeLoginWindow();
    if (context) {
      await context.close();
      context = null;
    }
    loginChrome = await launchLoginChrome(urls);
    return loginChrome;
  });
}

/** 平台是否已有登入 session cookie（不載入頁面；過期的 cookie 偵測不到） */
export async function hasSession(
  platform: Platform,
  opts: { headed?: boolean } = {},
): Promise<boolean> {
  const ctx = await getContext(opts);
  const cookies = await ctx.cookies(PLATFORM_URLS[platform]);
  return cookies.some(
    (c) => c.name === SESSION_COOKIES[platform] && c.value.length > 0,
  );
}

/**
 * 包住 MCP 工具的 handler：執行期間不會閒置關閉，
 * 全部結束後才開始計時，逾時就關掉背景瀏覽器（下次呼叫會自動重開）。
 */
export function withIdleClose<A extends unknown[], R>(
  handler: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args) => {
    activeOperations++;
    clearTimeout(idleTimer);
    try {
      const run = operationQueue.then(() => handler(...args));
      operationQueue = run.catch(() => {});
      return await run;
    } finally {
      activeOperations--;
      if (activeOperations === 0) {
        idleTimer = setTimeout(closeIfIdle, BROWSER_IDLE_TIMEOUT_MS);
        idleTimer.unref();
      }
    }
  };
}

function closeIfIdle(): void {
  void serialize(async () => {
    // 只關背景瀏覽器；登入視窗是使用者正在用的，不自動關
    if (activeOperations > 0 || !context) return;
    await context.close();
    context = null;
    console.error("瀏覽器閒置過久，已自動關閉");
  }).catch((err) => console.error("閒置關閉瀏覽器失敗：", err));
}

/**
 * 取得分頁但不導航——給需要在 goto 前掛 response listener 的流程
 * （例如搜尋頁的第一批結果是載入期間的 XHR，載入完才掛就漏掉了）。
 * 一樣經過頻率保險絲。
 */
export async function preparePage(
  opts: { headed?: boolean } = {},
): Promise<Page> {
  await throttle();
  const ctx = await getContext(opts);

  // 重用第一個分頁，避免分頁越開越多
  return ctx.pages()[0] ?? (await ctx.newPage());
}

/** 導航到指定 URL 並等待頁面穩定 */
export async function navigateAndSettle(
  page: Page,
  url: string,
): Promise<void> {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForTimeout(PAGE_SETTLE_MS);
}

/**
 * 開啟指定 URL 並等待頁面穩定。所有工具都應該透過這個函式拿 Page，
 * 才會經過頻率保險絲。
 */
export async function openPage(url: string): Promise<Page> {
  const page = await preparePage();
  await navigateAndSettle(page, url);
  return page;
}

export function closeBrowser(): Promise<void> {
  return serialize(async () => {
    if (context) {
      await context.close();
      context = null;
    }
  });
}
