import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.CREATOR_E2E_BASE ?? "http://127.0.0.1:3000";
const access = process.env.CREATOR_E2E_ACCESS;
const other = process.env.CREATOR_E2E_OTHER_ACCESS;
assert.ok(access && other, "Configure CREATOR_E2E_ACCESS and CREATOR_E2E_OTHER_ACCESS on a disposable database.");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const sample = `第一篇发布复盘 ${Date.now()}`;
const nextTitle = "第二篇 · 独立评测稿";

async function signIn(target, workspace, key) {
  await target.goto(base);
  await target.getByLabel("工作区名称").fill(workspace);
  await target.getByLabel("访问密钥").fill(key);
  await target.getByRole("button", { name: "进入工作台" }).click();
  await target.getByRole("heading", { level: 1, name: "素材库" }).waitFor();
}

const notice = (text) => page.getByRole("status").filter({ hasText: text }).waitFor();

async function newDraft(title, followUp = false) {
  await page.getByLabel("选题").fill(title);
  await page.getByRole("checkbox", { name: /实际开发笔记/ }).check();
  if (followUp) await page.getByLabel("沿用复盘假设").selectOption({ label: "测试首段加可归因试用链接" });
  await page.getByRole("button", { name: "手工起稿" }).click();
  await notice("稿件已创建");
  await page.getByLabel("母稿").fill("先展示复现步骤，再写可以核对的实际结果。");
  await page.getByLabel("X稿", { exact: true }).fill("X 试发表文稿。");
  await page.getByLabel("微信公众号稿").fill("公众号试发表文稿。");
  await page.getByLabel("小红书稿").fill("小红书试发表文稿。");
  await page.getByLabel("本次改稿理由").fill("用真实时间线替换套话");
  await page.getByRole("button", { name: "保存新版本" }).click();
  await notice("已保存新版本");
  await page.getByRole("checkbox", { name: /我已核对事实/ }).check();
  await page.getByRole("button", { name: "审核当前版本" }).click();
  await notice("已审核");
}

try {
  await signIn(page, "studio", access);
  await page.getByLabel("标题", { exact: true }).fill("实际开发笔记");
  await page.getByLabel("正文或节选").fill("我在周一修正了 GitHub Pages 上的一次缓存问题，实际试错时间 40 分钟。");
  await page.getByRole("button", { name: "保存素材" }).click();
  await notice("素材已入库");
  await page.getByRole("link", { name: "写作台" }).click();
  await newDraft(sample);

  const xDownload = await page.getByRole("link", { name: "导出 X" }).getAttribute("href");
  for (const channel of ["导出 X", "导出 微信公众号", "导出 小红书"]) {
    const href = await page.getByRole("link", { name: channel, exact: true }).getAttribute("href");
    const response = await page.request.get(new URL(href, base).href);
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-disposition"], /attachment/);
  }

  await page.getByLabel("实际发布日期").fill("2026-12-09");
  await page.getByLabel("实际发布链接").fill("https://x.com/example/status/42");
  await page.getByRole("button", { name: "登记发布" }).click();
  await notice("已登记发布记录");
  await page.getByLabel("从这次改稿提炼的文风规则").fill("首段使用真实开发时间线");
  await page.getByRole("button", { name: "提交候选规则" }).click();
  await notice("候选规则已送入评测");

  await page.getByRole("link", { name: "发布复盘" }).click();
  await page.getByLabel("阅读或曝光").fill("42");
  await page.getByLabel("可追踪点击").fill("0");
  await page.getByRole("button", { name: "保存数据" }).click();
  await notice("已保存分析快照");
  const cells = await page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "X", exact: true }) }).getByRole("cell").allTextContents();
  assert.deepEqual(cells, ["1", "421/1 条有数据", "01/1 条有数据", "—0/1 条有数据"]);
  await page.getByLabel("观察与待验证假设").fill("测试首段加可归因试用链接");
  await page.getByRole("button", { name: "保存复盘假设" }).click();
  await notice("复盘假设已保存");
  await page.getByLabel("观察窗口").selectOption("7d");
  await page.getByLabel("阅读或曝光").fill("90");
  await page.getByRole("button", { name: "保存数据" }).click();
  await notice("已保存分析快照");
  assert.equal(new URL(page.url()).searchParams.get("window"), "7d");

  await page.getByRole("link", { name: "写作台" }).click();
  await newDraft(nextTitle, true);
  await page.getByText("本篇待验证：测试首段加可归因试用链接").waitFor();
  await page.getByRole("link", { name: "文风版本" }).click();
  await page.getByLabel("独立评测稿件").selectOption({ label: nextTitle });
  await page.getByLabel("评测结果").selectOption("pass");
  await page.getByLabel("说明变化及事实核验结果").fill("首段增加可核对操作，原结论未变。");
  await page.getByRole("button", { name: "保存人工评测" }).click();
  await notice("独立样本评测已保存");
  await page.getByRole("button", { name: "批准并启用" }).click();
  await notice("已采用此文风版本");
  await page.getByRole("button", { name: "退回基线" }).click();
  await notice("已切回无规则基线");

  const otherPage = await browser.newPage();
  await signIn(otherPage, "other", other);
  assert.equal(await otherPage.getByText("实际开发笔记", { exact: true }).count(), 0);
  assert.equal((await otherPage.request.get(new URL(xDownload, base).href)).status(), 404);
  await page.getByRole("link", { name: /查看来源稿件/ }).click();
  await page.getByLabel("母稿").fill("审核后重新修改。");
  await page.getByText("请先保存编辑，再审核或导出。").waitFor();
  assert.equal(await page.getByRole("link", { name: "导出 X", exact: true }).count(), 0);
  await page.getByRole("button", { name: "保存新版本" }).click();
  await notice("已保存新版本");
  assert.equal((await page.request.get(new URL(xDownload, base).href)).status(), 409);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("link", { name: "素材库" }).click();
  await page.getByLabel("标题", { exact: true }).fill("旧页面私有素材");
  await page.getByLabel("正文或节选").fill("不得写入另一工作区。");
  const switcher = await context.newPage();
  await switcher.goto(base);
  await switcher.getByRole("button", { name: "退出" }).click();
  await switcher.getByRole("heading", { name: "打开编辑工作台" }).waitFor();
  await signIn(switcher, "other", other);
  await switcher.getByText("other", { exact: true }).waitFor();
  await page.bringToFront();
  await page.getByLabel("标题", { exact: true }).fill("旧页面私有素材");
  await page.getByLabel("正文或节选").fill("不得写入另一工作区。");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "保存素材" }) });
  assert.equal(await form.locator('input[name="workspace"]').inputValue(), "studio");
  await form.evaluate((element) => element.requestSubmit());
  await page.getByRole("alert").filter({ hasText: "已切换工作区" }).waitFor();
  await switcher.reload();
  assert.equal(await switcher.getByText("旧页面私有素材", { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS: PostgreSQL + Chromium, 2 workspaces, 3 exports, metric snapshots, follow-up, voice approval/rollback, stale edits, session switching and 390px layout.");
} catch (error) {
  console.error("E2E page:", await page.locator("body").innerText().catch(() => ""));
  throw error;
} finally {
  await browser.close();
}
