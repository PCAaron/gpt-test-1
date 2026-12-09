import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

export const channels = ["x", "wechat", "rednote"] as const;
export type Channel = (typeof channels)[number];
export const channelNames: Record<Channel, string> = {
  x: "X",
  wechat: "微信公众号",
  rednote: "小红书",
};

export const windows = ["24h", "7d"] as const;
export type Window = (typeof windows)[number];
export const article = z.object({
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(18000),
  variants: z.object({
    x: z.string().trim().max(3500),
    wechat: z.string().trim().max(18000),
    rednote: z.string().trim().max(3500),
  }),
});
export type Article = z.infer<typeof article>;
export type SourceKind = "author" | "reference" | "voice";
export type Source = {
  id: string;
  origin: "manual" | "notion" | "rss" | "x";
  kind: SourceKind;
  title: string;
  text: string;
  url: string;
  digest: string;
  createdAt: string;
};
export type SourceInput = Omit<Source, "id" | "digest" | "createdAt">;
export type Revision = Article & {
  sourceIds: string[];
  styleId: string | null;
  note: string;
  approvedAt: string | null;
};
export type Draft = {
  id: string;
  revisions: Revision[];
};
export type Publication = {
  id: string;
  draftId: string;
  revision: number;
  channel: Channel;
  url: string;
  date: string;
};
export type Metrics = {
  publicationId: string;
  window: Window;
  views: number | null;
  clicks: number | null;
  trials: number | null;
  capturedAt: string;
};
export type Rule = {
  id: string;
  text: string;
  fromDraft: string;
  fromRevision: number;
  evaluation: { draftId: string; revision: number; passed: boolean; note: string } | null;
  approvedAt: string | null;
};
export type FollowUp = {
  id: string;
  publicationId: string;
  window: Window;
  hypothesis: string;
  metricCapturedAt: string;
  nextDraftId: string | null;
};
export type Workspace = {
  sources: Source[];
  drafts: Draft[];
  publications: Publication[];
  metrics: Metrics[];
  rules: Rule[];
  activeRuleId: string | null;
  followUps: FollowUp[];
};
export const emptyWorkspace = (): Workspace => ({
  sources: [],
  drafts: [],
  publications: [],
  metrics: [],
  rules: [],
  activeRuleId: null,
  followUps: [],
});

export class CreatorError extends Error {}

export function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new CreatorError(message);
  return value;
}

export function safeLink(value: string): string {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Form validation uses a stable, user-facing message.
  }
  throw new CreatorError("链接必须是有效的 HTTP 或 HTTPS 地址。");
}

export function addSources(workspace: Workspace, items: SourceInput[]) {
  for (const item of items) {
    const digest = createHash("sha256")
      .update(JSON.stringify([item.origin, item.kind, item.url, item.title, item.text]))
      .digest("hex");
    if (workspace.sources.some((existing) => existing.digest === digest)) continue;
    workspace.sources.unshift({ ...item, digest, id: randomUUID(), createdAt: new Date().toISOString() });
  }
}

export function selectEvidence(workspace: Workspace, ids: string[]) {
  if (ids.length === 0 || ids.length > 8 || new Set(ids).size !== ids.length) {
    throw new CreatorError("请选择 1 到 8 条不同的素材。");
  }
  const sources = ids.map((id) => required(workspace.sources.find((item) => item.id === id), "素材已不存在。"));
  if (!sources.some((source) => source.kind === "author")) {
    throw new CreatorError("选题至少需要一条你确认属于自己的观点素材。");
  }
  return sources;
}

export function startDraft(
  workspace: Workspace, articleInput: Article, sourceIds: string[], styleId: string | null,
): string {
  selectEvidence(workspace, sourceIds);
  if (styleId && !workspace.rules.some((rule) => rule.id === styleId && rule.approvedAt)) {
    throw new CreatorError("所选文风版本已失效。");
  }
  const id = randomUUID();
  workspace.drafts.unshift({ id, revisions: [{ ...articleInput, sourceIds, styleId, note: "", approvedAt: null }] });
  return id;
}

export function currentDraft(workspace: Workspace, id: string, expectedRevision?: number) {
  const draft = required(workspace.drafts.find((item) => item.id === id), "稿件不存在。");
  if (expectedRevision !== undefined && draft.revisions.length !== expectedRevision) {
    throw new CreatorError("稿件已在其他窗口更新，请刷新后重新提交。");
  }
  return draft;
}

export function saveDraft(workspace: Workspace, id: string, expected: number, content: Article, note: string) {
  const draft = currentDraft(workspace, id, expected);
  const prior = draft.revisions[expected - 1];
  draft.revisions.push({ ...prior, ...content, note, approvedAt: null });
}

export function approveDraft(workspace: Workspace, id: string, expected: number) {
  const draft = currentDraft(workspace, id, expected);
  const revision = draft.revisions[expected - 1];
  if (channels.some((channel) => !revision.variants[channel])) throw new CreatorError("请先保存三个渠道的文稿。");
  revision.approvedAt ??= new Date().toISOString();
}

export function addPublication(workspace: Workspace, post: Omit<Publication, "id">) {
  const draft = currentDraft(workspace, post.draftId, post.revision);
  if (!draft.revisions[post.revision - 1].approvedAt) throw new CreatorError("请先审核当前稿件版本。");
  const existing = workspace.publications.find((item) => item.channel === post.channel && item.url === post.url);
  if (existing) {
    if (existing.draftId === post.draftId && existing.revision === post.revision && existing.date === post.date) return;
    throw new CreatorError("这个渠道链接已归档到另一份发布记录。");
  }
  workspace.publications.unshift({ ...post, id: randomUUID() });
}

export function recordMetrics(workspace: Workspace, input: Omit<Metrics, "capturedAt">) {
  required(workspace.publications.find((item) => item.id === input.publicationId), "发布记录不存在。");
  if ([input.views, input.clicks, input.trials].every((value) => value === null)) {
    throw new CreatorError("至少填写一项已知数据。");
  }
  workspace.metrics.unshift({ ...input, capturedAt: new Date().toISOString() });
}

export function metricsByChannel(workspace: Workspace, window: Window) {
  return channels.map((channel) => {
    const records = workspace.publications
      .filter((item) => item.channel === channel)
      .map((post) => workspace.metrics.find((metric) => metric.publicationId === post.id && metric.window === window));
    const total = (metric: "views" | "clicks" | "trials") => {
      const values = records.flatMap((record) => record?.[metric] ?? []);
      return { value: values.length ? values.reduce((sum, value) => sum + value, 0) : null, count: values.length };
    };
    return { channel, posts: records.length, views: total("views"), clicks: total("clicks"), trials: total("trials") };
  });
}

export function proposeRule(workspace: Workspace, draftId: string, expected: number, text: string) {
  const draft = currentDraft(workspace, draftId, expected);
  const prior = draft.revisions[expected - 1];
  if (!prior.approvedAt || !prior.note) throw new CreatorError("候选规则需要来自已审核且记录改稿理由的稿件。");
  workspace.rules.unshift({ id: randomUUID(), text, fromDraft: draftId, fromRevision: expected, evaluation: null, approvedAt: null });
}

export function evaluateRule(workspace: Workspace, ruleId: string, draftId: string, passed: boolean, note: string) {
  const rule = required(workspace.rules.find((item) => item.id === ruleId), "规则不存在。");
  if (rule.approvedAt || rule.evaluation) throw new CreatorError("候选规则已评测，请创建新候选记录。");
  if (rule.fromDraft === draftId) throw new CreatorError("请用另一篇文章评测候选规则。");
  const draft = currentDraft(workspace, draftId);
  if (!draft.revisions.at(-1)?.approvedAt) throw new CreatorError("评测文章需要先通过审核。");
  rule.evaluation = { draftId, revision: draft.revisions.length, passed, note };
}

export function activateRule(workspace: Workspace, id: string | null) {
  if (id) {
    const rule = required(workspace.rules.find((item) => item.id === id), "规则不存在。");
    if (!rule.evaluation?.passed) throw new CreatorError("文风规则必须先通过另一篇文章的评测。");
    rule.approvedAt ??= new Date().toISOString();
  }
  workspace.activeRuleId = id;
}

export function saveFollowUp(workspace: Workspace, publicationId: string, window: Window, hypothesis: string) {
  const snapshot = required(
    workspace.metrics.find((item) => item.publicationId === publicationId && item.window === window),
    "请先登记这个观察窗口的数据。",
  );
  workspace.followUps.unshift({
    id: randomUUID(), publicationId, window, hypothesis, metricCapturedAt: snapshot.capturedAt, nextDraftId: null,
  });
}

export function connectFollowUp(workspace: Workspace, followUpId: string, draftId: string) {
  const item = required(workspace.followUps.find((entry) => entry.id === followUpId), "复盘假设已不存在。");
  if (item.nextDraftId) throw new CreatorError("这个复盘假设已关联稿件，请刷新后查看。");
  item.nextDraftId = draftId;
}
