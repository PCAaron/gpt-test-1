import "server-only";
import { workspaceSetting } from "./session";

export function integrations(workspaceId: string) {
  const notionToken = workspaceSetting("NOTION_TOKEN", workspaceId);
  const notionPages = (workspaceSetting("NOTION_PAGES", workspaceId) ?? "").split(",").flatMap((entry) => {
    const [id, ...title] = entry.split(":");
    const clean = id.trim().toLowerCase();
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(clean)) return [];
    return [{ id: clean, title: title.join(":").trim().slice(0, 160) || clean }];
  });
  const rss = workspaceSetting("RSS_URL", workspaceId);
  const xToken = workspaceSetting("X_TOKEN", workspaceId);
  const xUser = workspaceSetting("X_USER_ID", workspaceId);
  const modelToken = workspaceSetting("MODEL_KEY", workspaceId);
  const model = workspaceSetting("MODEL_NAME", workspaceId);

  return {
    productUrl: workspaceSetting("PRODUCT_URL", workspaceId),
    notion: notionToken && notionPages.length > 0 ? { token: notionToken, pages: notionPages } : null,
    rss: rss?.startsWith("https://") ? rss : null,
    x: xToken && xUser && /^\d{1,24}$/.test(xUser) ? { token: xToken, userId: xUser } : null,
    model: modelToken && model ? { token: modelToken, name: model } : null,
  };
}
