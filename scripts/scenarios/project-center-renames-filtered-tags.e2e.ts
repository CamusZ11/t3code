/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Renaming a tag keeps the active project filter, including in Chinese",
  WEB,
  async ({ t3, browser, app, screen }) => {
    await browser.addInitScript(() => {
      localStorage.setItem("t3code:client-settings:v1", JSON.stringify({ language: "zh" }));
    });
    await browser.setViewport({ width: 1360, height: 900 });
    await t3.project("运营报表");
    await t3.project("数据仓库");
    await t3.project("产品文档");
    await t3.open("/project-center");
    const dialog = screen.getByRole("dialog");
    const tags = screen.getByRole("group", "标签", { exact: true });
    const report = screen.getByRole("button", "运营报表", { exact: true });
    await report.tap();
    await dialog.getByRole("button", "项目状态为待开始").tap();
    await screen.getByRole("menuitem", "进行中").tap();
    await expect(dialog.getByRole("button", "项目状态为进行中")).toBeVisible();
    await dialog.getByRole("button", "星标项目", { exact: true }).tap();
    await expect(dialog.getByRole("button", "取消星标")).toBeVisible();
    await dialog.getByRole("button", "编辑项目").tap();
    await dialog.getByRole("textbox", "新标签").fill("数据");
    await dialog.getByRole("button", "添加标签").tap();
    await dialog.getByRole("textbox", "新标签").fill("报表");
    await dialog.getByRole("textbox", "下一步").fill("确认本月仓储费用的统计口径");
    await dialog.getByRole("button", "保存更改").tap();
    await expect(dialog.getByText("确认本月仓储费用的统计口径")).toBeVisible();
    await dialog.getByRole("button", "关闭", { exact: true }).tap();
    await dialog.waitFor({ state: "hidden" });
    await tags.getByRole("button", "数据", { exact: true }).tap();
    await tags.getByRole("button", "报表", { exact: true }).tap();
    await tags.getByRole("button", "管理标签").tap();
    await dialog.getByRole("button", "重命名标签「报表」").tap();
    await dialog.getByRole("textbox", "重命名标签").fill("财务");
    await dialog.getByRole("button", "重命名标签", { exact: true }).tap();
    await screen.getByRole("alertdialog").getByRole("button", "确认", { exact: true }).tap();
    await expect(dialog.getByRole("button", "重命名标签「财务」")).toBeVisible();
    await dialog.getByRole("button", "完成", { exact: true }).tap();
    await expect(report).toBeVisible();
    await expect(screen.getByRole("button", "产品文档", { exact: true })).not.toBeVisible();
    await expect(tags.getByRole("button", "财务", { exact: true })).toBeVisible();
    await screen.getByRole("button", "清除筛选").tap();
    await expect(screen.getByRole("button", "产品文档", { exact: true })).toBeVisible();
    await app.screenshot("project-center-zh");
  },
);
