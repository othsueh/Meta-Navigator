import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { BROWSER_PROFILE_DIR } from "../config.js";

/** 找出這台電腦上一般版 Google Chrome 的執行檔 */
function findChrome(): string {
  const candidates =
    process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
      : process.platform === "win32"
        ? [
            process.env.PROGRAMFILES,
            process.env["PROGRAMFILES(X86)"],
            process.env.LOCALAPPDATA,
          ]
            .filter((dir): dir is string => Boolean(dir))
            .map((dir) =>
              path.join(dir, "Google", "Chrome", "Application", "chrome.exe"),
            )
        : ["/opt/google/chrome/chrome"];

  const found = candidates.find((file) => existsSync(file));
  if (!found) {
    throw new Error("找不到 Google Chrome，請先安裝：https://www.google.com/chrome/");
  }
  return found;
}

/**
 * 用一般方式（不經 Playwright）開 Chrome 讓使用者手動登入。
 * 使用專案自己的 profile，不會碰到使用者平常的 Chrome。
 */
export async function launchLoginChrome(urls: string[]): Promise<ChildProcess> {
  const child = spawn(
    findChrome(),
    [
      `--user-data-dir=${BROWSER_PROFILE_DIR}`,
      // 這兩個要和 Playwright 的預設一致，否則兩邊加密 cookie 的金鑰不同，
      // 登入後 Playwright 會讀不到 session
      "--use-mock-keychain",
      "--password-store=basic",
      "--no-first-run",
      "--no-default-browser-check",
      ...urls,
    ],
    { stdio: "ignore" },
  );

  // profile 已被另一個 Chrome 使用時，新的 process 會立刻結束
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 3_000);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(
        new Error(
          "登入視窗無法開啟：browser-profile-chrome/ 可能正被另一個瀏覽器使用，請先關閉它",
        ),
      );
    });
  });
  return child;
}

export function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

/** 請 Chrome 正常結束（會先把 cookie 寫回磁碟），並等到它真的結束 */
export async function quitChrome(child: ChildProcess): Promise<void> {
  if (!isRunning(child)) return;
  const exited = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  child.kill("SIGTERM");
  await exited;
}
