"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  activateRule, addPublication, addSources, approveDraft, article, channels, connectFollowUp, CreatorError, evaluateRule,
  proposeRule, recordMetrics, required, safeLink, saveDraft, saveFollowUp, selectEvidence, startDraft, windows,
} from "@/creator/domain";
import { integrations } from "@/creator/server/config";
import { generateArticle, notionPage, readFeed, readX } from "@/creator/server/providers";
import { login, logout, workspaceSession } from "@/creator/server/session";
import { changeWorkspace, readWorkspace, reserveProviderCall } from "@/creator/server/store";

const sections = ["sources", "drafts", "analytics", "voice"] as const;

function field(data: FormData, name: string, max: number, min = 0) {
  const result = z.string().trim().min(min).max(max).safeParse(data.get(name) ?? "");
  if (!result.success) throw new CreatorError("请检查必填项及字数限制。");
  return result.data;
}

function id(data: FormData, name: string) {
  const result = z.uuid().safeParse(data.get(name));
  if (!result.success) throw new CreatorError("记录编号无效。");
  return result.data;
}

function choice<T extends string>(data: FormData, name: string, options: readonly T[]): T {
  return required(options.find((item) => item === data.get(name)), "选项无效。");
}

function number(data: FormData, name: string, min: number, max: number): number | null {
  const raw = field(data, name, 12);
  if (!raw) return null;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new CreatorError("请填写有效范围内的整数。");
  }
  return value;
}

function revision(data: FormData) {
  const value = number(data, "revision", 1, 100000);
  if (value === null) throw new CreatorError("缺少稿件版本。");
  return value;
}

async function reserve(workspaceId: string, provider: string, limit: number) {
  if (!(await reserveProviderCall(workspaceId, provider, limit))) {
    throw new CreatorError("请求过于频繁或已达当天用量，请稍后重试。");
  }
}

export async function authenticate(data: FormData) {
  const id = data.get("workspace");
  const token = data.get("access");
  if (typeof id !== "string" || typeof token !== "string" || token.length > 256 || !(await login(id.trim(), token))) {
    redirect("/?login=invalid");
  }
  redirect("/");
}

export async function signOut() {
  await logout();
  redirect("/");
}

async function execute(workspaceId: string, action: string, data: FormData): Promise<{ note: string; draft?: string }> {
  switch (action) {
    case "add-source": {
      const kind = choice(data, "kind", ["author", "reference", "voice"] as const);
      const url = field(data, "url", 1500);
      const source = {
        origin: "manual" as const,
        kind,
        title: field(data, "title", 160, 1),
        text: field(data, "text", 12000, 1),
        url: url ? safeLink(url) : "",
      };
      if (kind === "reference" && !source.url) throw new CreatorError("外部资料需提供原文链接。");
      await changeWorkspace(workspaceId, action, (workspace) => addSources(workspace, [source]));
      return { note: "素材已入库。" };
    }
    case "import-notion": {
      const config = integrations(workspaceId).notion;
      if (!config) throw new CreatorError("工作区尚未配置 Notion 连接。");
      const page = required(config.pages.find((item) => item.id === data.get("page")), "页面未在工作区授权范围内。");
      const kind = choice(data, "kind", ["author", "reference", "voice"] as const);
      if (data.get("consent") !== "on") throw new CreatorError("请确认你有权导入这些内容及其归属。");
      await reserve(workspaceId, "notion", 20);
      const source = await notionPage(config.token, page.id, page.title, kind);
      await changeWorkspace(workspaceId, action, (workspace) => addSources(workspace, [source]));
      return { note: "授权 Notion 页面已导入。" };
    }
    case "import-feed":
    case "import-x": {
      const config = integrations(workspaceId);
      const rss = action === "import-feed" ? config.rss : null;
      const x = action === "import-x" ? config.x : null;
      if (!rss && !x) throw new CreatorError("此来源尚未配置。");
      await reserve(workspaceId, action, 8);
      const sources = rss ? await readFeed(rss) : await readX(x!.token, x!.userId);
      await changeWorkspace(workspaceId, action, (workspace) => addSources(workspace, sources));
      return { note: `读取到 ${sources.length} 条来源记录，重复内容已合并。` };
    }
    case "start-draft": {
      const title = field(data, "title", 160, 1);
      const sourceIds = data.getAll("source").map((value) => z.uuid().safeParse(value));
      if (sourceIds.some((sourceId) => !sourceId.success)) throw new CreatorError("素材编号无效。");
      const ids = sourceIds.map((sourceId) => sourceId.data as string);
      const workspace = await readWorkspace(workspaceId);
      const sources = selectEvidence(workspace, ids);
      const followUp = data.get("followUp")
        ? required(workspace.followUps.find((item) => !item.nextDraftId && item.id === data.get("followUp")), "复盘假设已不存在或已被采用。")
        : null;
      const style = workspace.rules.find((rule) => rule.id === workspace.activeRuleId && rule.approvedAt);
      let content = { title, body: "", variants: { x: "", wechat: "", rednote: "" } };
      if (data.get("mode") === "ai") {
        const config = integrations(workspaceId).model;
        if (!config) throw new CreatorError("请先为工作区配置模型。");
        if (data.get("consent") !== "on") throw new CreatorError("请授权将所选素材和当前文风规则发送给模型。");
        await reserve(workspaceId, "model", 12);
        content = await generateArticle(config.token, config.name, title, sources, style?.text ?? null, followUp?.hypothesis ?? null);
      }
      const draft = await changeWorkspace(workspaceId, action, (workspace) => {
        const draftId = startDraft(workspace, content, ids, style?.id ?? null);
        if (followUp) connectFollowUp(workspace, followUp.id, draftId);
        return draftId;
      });
      return { note: "稿件已创建。", draft };
    }
    case "save-draft": {
      const draft = id(data, "draft");
      const content = article.safeParse({
        title: data.get("title"),
        body: data.get("body"),
        variants: Object.fromEntries(channels.map((channel) => [channel, data.get(channel)])),
      });
      if (!content.success) throw new CreatorError("请填写有效的标题和母稿，各渠道稿需符合字数限制。");
      const note = field(data, "note", 800);
      await changeWorkspace(workspaceId, action, (workspace) => saveDraft(workspace, draft, revision(data), content.data, note));
      return { note: "已保存新版本，请重新核对后审核。", draft };
    }
    case "approve-draft": {
      const draft = id(data, "draft");
      if (data.get("review") !== "on") throw new CreatorError("请确认原文依据、观点归属和三端版本。");
      await changeWorkspace(workspaceId, action, (workspace) => approveDraft(workspace, draft, revision(data)));
      return { note: "已审核，可导出当前版本。", draft };
    }
    case "record-publication": {
      const draft = id(data, "draft");
      const date = z.iso.date().safeParse(data.get("date"));
      if (!date.success) throw new CreatorError("请填写实际发布时间。");
      const publication = {
        draftId: draft, revision: revision(data), date: date.data,
        channel: choice(data, "channel", channels), url: safeLink(field(data, "url", 1500, 1)),
      };
      await changeWorkspace(workspaceId, action, (workspace) => addPublication(workspace, publication));
      return { note: "已登记发布记录。", draft };
    }
    case "record-metrics": {
      const metrics = {
        publicationId: id(data, "post"),
        window: choice(data, "window", windows),
        views: number(data, "views", 0, 1000000000),
        clicks: number(data, "clicks", 0, 1000000000),
        trials: number(data, "trials", 0, 1000000000),
      };
      await changeWorkspace(workspaceId, action, (workspace) => recordMetrics(workspace, metrics));
      return { note: "已保存分析快照。" };
    }
    case "record-follow-up": {
      const publication = id(data, "post");
      const window = choice(data, "window", windows);
      const hypothesis = field(data, "hypothesis", 600, 1);
      await changeWorkspace(workspaceId, action, (workspace) => saveFollowUp(workspace, publication, window, hypothesis));
      return { note: "复盘假设已保存，可在下一篇选题中引用。" };
    }
    case "propose-rule": {
      const draft = id(data, "draft");
      const text = field(data, "rule", 600, 1);
      await changeWorkspace(workspaceId, action, (workspace) => proposeRule(workspace, draft, revision(data), text));
      return { note: "候选规则已送入评测。", draft };
    }
    case "evaluate-rule": {
      const rule = id(data, "rule");
      const fixture = id(data, "fixture");
      const passed = choice(data, "result", ["pass", "fail"] as const) === "pass";
      const note = field(data, "note", 800, 1);
      await changeWorkspace(workspaceId, action, (workspace) => evaluateRule(workspace, rule, fixture, passed, note));
      return { note: "独立样本评测已保存。" };
    }
    case "activate-rule": {
      const rule = data.get("rule") ? id(data, "rule") : null;
      await changeWorkspace(workspaceId, action, (workspace) => activateRule(workspace, rule));
      return { note: rule ? "已采用此文风版本。" : "已切回无规则基线。" };
    }
    default:
      throw new CreatorError("操作不存在。");
  }
}

export async function mutate(data: FormData) {
  const workspaceId = await workspaceSession();
  if (!workspaceId) redirect("/");
  if (data.get("workspace") !== workspaceId) return "你已切换工作区。请刷新当前页面后再提交。";
  const section = sections.find((item) => item === data.get("section")) ?? "sources";
  const action = String(data.get("action") ?? "");
  let draft = z.uuid().safeParse(data.get("draft")).data;
  let note: string;
  try {
    const result = await execute(workspaceId, action, data);
    draft = result.draft ?? draft;
    note = result.note;
  } catch (failure) {
    if (!(failure instanceof CreatorError)) {
      console.error("creator_action_failed", { action: action.slice(0, 50), type: failure instanceof Error ? failure.name : "unknown" });
    }
    return failure instanceof CreatorError ? failure.message : "操作未能完成，请稍后重试。";
  }
  const params = new URLSearchParams({ tab: section, notice: note });
  if (draft) params.set("draft", draft);
  const window = data.get("window");
  if (section === "analytics" && (window === "24h" || window === "7d")) params.set("window", window);
  revalidatePath("/");
  redirect(`/?${params}`);
}
