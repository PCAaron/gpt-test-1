import { CreatorError, type Channel, type Revision } from "./domain";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function exportDraft(draft: Revision, channel: Channel) {
  if (!draft.approvedAt) throw new CreatorError("稿件尚未审核。");
  const content = draft.variants[channel];
  if (channel === "wechat") {
    const paragraphs = content.split(/\n\s*\n/).map((part) => `<p>${escapeHtml(part).replaceAll("\n", "<br>")}</p>`);
    return {
      filename: "wechat.html",
      type: "text/html",
      body: `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${escapeHtml(draft.title)}</title><article><h1>${escapeHtml(draft.title)}</h1>${paragraphs.join("")}</article></html>`,
    };
  }
  return { filename: channel === "x" ? "x.txt" : "rednote.txt", type: "text/plain", body: content };
}

export function trackingLink(value: string | undefined, draft: string, revision: number, channel: Channel) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.searchParams.set("utm_source", channel);
    url.searchParams.set("utm_medium", "organic_social");
    url.searchParams.set("utm_campaign", "creator_os_trial");
    url.searchParams.set("utm_content", `${draft}-v${revision}`);
    return url.href;
  } catch {
    return null;
  }
}
