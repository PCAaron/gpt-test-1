import { z } from "zod";
import { channels } from "@/creator/domain";
import { exportDraft } from "@/creator/export";
import { workspaceSession } from "@/creator/server/session";
import { readWorkspace } from "@/creator/server/store";

export async function GET(request: Request) {
  const workspaceId = await workspaceSession();
  if (!workspaceId) return new Response(null, { status: 401 });
  const params = new URL(request.url).searchParams;
  const query = z.object({ draft: z.uuid(), channel: z.enum(channels), revision: z.coerce.number().int().min(1) })
    .safeParse(Object.fromEntries(params));
  if (!query.success) return new Response(null, { status: 400 });

  const { draft, channel, revision } = query.data;
  const state = await readWorkspace(workspaceId);
  const saved = state.drafts.find((item) => item.id === draft);
  if (!saved) return new Response(null, { status: 404 });
  const latest = saved.revisions.at(-1);
  if (revision !== saved.revisions.length || !latest?.approvedAt) return new Response(null, { status: 409 });
  const file = exportDraft(latest, channel);
  return new Response(file.body, {
    headers: {
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Content-Type": `${file.type}; charset=utf-8`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
