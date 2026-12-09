import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activateRule, addPublication, addSources, approveDraft, connectFollowUp, emptyWorkspace, evaluateRule,
  metricsByChannel, proposeRule, recordMetrics, saveDraft, saveFollowUp, selectEvidence, startDraft,
} from "../src/creator/domain";
import { exportDraft, trackingLink } from "../src/creator/export";
import { generateArticle, notionPage, readFeed, readX } from "../src/creator/server/providers";

const sample = { title: "一次真上线", body: "母稿 [1]", variants: { x: "短文", wechat: "<script>示例</script>", rednote: "笔记" } };
const author = { origin: "manual", kind: "author", title: "笔记", text: "作者观点", url: "" } as const;

test("保留来源和稿件历史，并拒绝过期编辑及审核后重新编辑的导出", () => {
  const state = emptyWorkspace();
  addSources(state, [author, author, { ...author, text: "新内容" }]);
  assert.equal(state.sources.length, 2);
  const draftId = startDraft(state, sample, [state.sources[0].id], null);
  assert.throws(() => exportDraft(state.drafts[0].revisions[0], "wechat"), /尚未审核/);
  approveDraft(state, draftId, 1);
  assert.match(exportDraft(state.drafts[0].revisions[0], "wechat").body, /&lt;script&gt;/);
  saveDraft(state, draftId, 1, { ...sample, body: "修订" }, "事实更具体");
  assert.throws(() => saveDraft(state, draftId, 1, sample, ""), /其他窗口/);
  assert.equal(state.drafts[0].revisions[0].body, sample.body);
  assert.equal(state.drafts[0].revisions[1].approvedAt, null);
  assert.equal(new URL(trackingLink("https://example.com/", draftId, 2, "x")!).searchParams.get("utm_content"), `${draftId}-v2`);
});

test("文风样本和第三方材料不能冒充作者观点", () => {
  const state = emptyWorkspace();
  addSources(state, [{ ...author, kind: "voice" }, { ...author, kind: "reference" }]);
  assert.throws(() => selectEvidence(state, state.sources.map((item) => item.id)), /本人|自己/);
});

test("分析分时间窗，保留真实零值和缺失状态，复盘可关联下一篇", () => {
  const state = emptyWorkspace();
  addSources(state, [author]);
  const draftId = startDraft(state, sample, [state.sources[0].id], null);
  const post = { draftId, date: "2026-12-09", channel: "x" as const, revision: 1, url: "https://x.com/sample/status/1" };
  assert.throws(() => addPublication(state, post), /先审核/);
  approveDraft(state, draftId, 1);
  addPublication(state, post);
  addPublication(state, post);
  assert.equal(state.publications.length, 1);
  const publicationId = state.publications[0].id;
  recordMetrics(state, { publicationId, window: "24h", views: 100, clicks: 0, trials: null });
  assert.deepEqual(metricsByChannel(state, "24h")[0].clicks, { value: 0, count: 1 });
  assert.deepEqual(metricsByChannel(state, "24h")[0].trials, { value: null, count: 0 });
  assert.deepEqual(metricsByChannel(state, "7d")[0].views, { value: null, count: 0 });
  assert.throws(() => saveFollowUp(state, publicationId, "7d", "新实验"), /先登记/);
  saveFollowUp(state, publicationId, "24h", "下一篇把试用链接提前到首段");
  connectFollowUp(state, state.followUps[0].id, draftId);
  assert.equal(state.followUps[0].nextDraftId, draftId);
  assert.throws(() => connectFollowUp(state, state.followUps[0].id, draftId), /已关联/);
});

test("规则经独立样本评测和批准后启用，并可回退", () => {
  const state = emptyWorkspace();
  addSources(state, [author]);
  const ids = [state.sources[0].id];
  const first = startDraft(state, sample, ids, null);
  const fixture = startDraft(state, { ...sample, title: "独立样本" }, ids, null);
  saveDraft(state, first, 1, sample, "用证据开场");
  approveDraft(state, first, 2);
  approveDraft(state, fixture, 1);
  proposeRule(state, first, 2, "首段写真实操作");
  const rule = state.rules[0].id;
  assert.throws(() => activateRule(state, rule), /评测/);
  assert.throws(() => evaluateRule(state, rule, first, true, "同篇"), /另一篇/);
  evaluateRule(state, rule, fixture, true, "事实完整");
  activateRule(state, rule);
  const next = startDraft(state, sample, ids, rule);
  assert.equal(state.drafts.find((item) => item.id === next)?.revisions[0].styleId, rule);
  activateRule(state, null);
  assert.equal(state.activeRuleId, null);
});

test("Notion 读取授权页面的分页及子块，不进入子页", async () => {
  const page = "11111111-1111-4111-8111-111111111111";
  const child = "22222222-2222-4222-8222-222222222222";
  const forbidden = "33333333-3333-4333-8333-333333333333";
  const calls: string[] = [];
  const mock: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.href);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer simulated");
    if (url.pathname.includes(forbidden)) throw new Error("Should not enter the subpage");
    if (url.pathname.includes(child) || url.searchParams.get("start_cursor")) {
      return Response.json({ results: [{
        id: child, type: "paragraph", has_children: false, paragraph: {
          rich_text: [{ plain_text: url.pathname.includes(child) ? "嵌套文字" : "分页文字" }],
        },
      }], has_more: false, next_cursor: null });
    }
    return Response.json({
      results: [
        { id: child, type: "toggle", has_children: true, toggle: { rich_text: [{ plain_text: "示例表达" }] } },
        { id: forbidden, type: "child_page", has_children: true },
      ],
      has_more: true, next_cursor: "next",
    });
  };
  const source = await notionPage("simulated", page, "写作样本", "voice", mock);
  assert.equal(source.text, "示例表达\n\n嵌套文字\n\n分页文字");
  assert.equal(source.kind, "voice");
  assert.equal(calls.length, 3);
});

test("RSS 和 X 仅生产外部参考，保留来源地址", async () => {
  const xml = `<rss version="2.0"><channel><title>示例</title><item><title>发布日志</title><link>https://example.com/log</link><description>一个可核验的例子</description></item></channel></rss>`;
  const [rss] = await readFeed("https://example.com/feed.xml", async () => new Response(xml));
  const [post] = await readX("simulated", "42", async (input) => {
    assert.equal(new URL(String(input)).pathname, "/2/users/42/tweets");
    return Response.json({ meta: { result_count: 1 }, data: [{ id: "17", text: "公开帖子" }] });
  });
  assert.equal(rss.kind, "reference");
  assert.equal(rss.url, "https://example.com/log");
  assert.equal(post.origin, "x");
  assert.equal(post.url, "https://x.com/i/web/status/17");
});

test("模型只收到所选素材片段，拒绝不完整结果", async () => {
  const sources = emptyWorkspace();
  addSources(sources, [author]);
  const generated = await generateArticle("simulated", "stub", "测试", sources.sources, null, "假设", async (_, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.store, false);
    assert.equal(JSON.parse(body.input).evidence[0].text, author.text);
    return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(sample) }] }] });
  });
  assert.deepEqual(generated, sample);
  await assert.rejects(
    generateArticle("simulated", "stub", "测试", sources.sources, null, null, async () => {
      return Response.json({ status: "incomplete", output: [] });
    }), /没有完成/,
  );
});
