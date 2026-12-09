import Link from "next/link";
import { channels, channelNames, metricsByChannel, type Draft, type Source, type Window, type Workspace } from "@/creator/domain";
import { trackingLink } from "@/creator/export";
import { integrations } from "@/creator/server/config";
import { workspaceSession } from "@/creator/server/session";
import { readWorkspace } from "@/creator/server/store";
import { ActionForm, DraftRevisionGuard, SavedRevisionOnly, WorkspaceFormScope } from "./action-form";
import { authenticate, signOut } from "./actions";

const sectionNames = {
  sources: "素材库",
  drafts: "写作台",
  analytics: "发布复盘",
  voice: "文风版本",
};
type Section = keyof typeof sectionNames;
const sourceNames = { author: "本人观点", reference: "外部参考", voice: "本人文风样本" };
const originNames = { manual: "手工", notion: "Notion", rss: "RSS", x: "X" };

function SourceKind() {
  return <select name="kind" aria-label="素材归属">{Object.entries(sourceNames).map(([kind, label]) => (
    <option key={kind} value={kind}>{label}</option>
  ))}</select>;
}

function SourceCard({ source }: { source: Source }) {
  return (
    <article className="source">
      <div className="tagline">{sourceNames[source.kind]} <span>·</span> {originNames[source.origin]}</div>
      <h3>{source.title}</h3>
      <p>{source.text.length > 260 ? `${source.text.slice(0, 260)}…` : source.text}</p>
      {source.url && <a href={source.url} target="_blank" rel="noreferrer">原始链接 ↗</a>}
    </article>
  );
}

function Sources({ state, config }: { state: Workspace; config: ReturnType<typeof integrations> }) {
  return (
    <div className="columns">
      <section className="panel">
        <h2>添加素材</h2>
        <ActionForm action="add-source" section="sources">
          <label>归属<SourceKind /></label>
          <label>标题<input name="title" maxLength={160} required /></label>
          <label>原文链接<input name="url" type="url" placeholder="https://" maxLength={1500} /></label>
          <label>正文或节选<textarea name="text" maxLength={12000} rows={5} required /></label>
          <button type="submit">保存素材</button>
        </ActionForm>
        <div className="divider" />
        <h2>导入来源</h2>
        {config.notion ? (
          <ActionForm action="import-notion" section="sources">
            <label>授权的 Notion 页面<select name="page">{config.notion.pages.map((page) => (
              <option key={page.id} value={page.id}>{page.title}</option>
            ))}</select></label>
            <label>归属<SourceKind /></label>
            <label className="check"><input type="checkbox" name="consent" required />我确认有权导入该页面，并已核对内容归属。</label>
            <button type="submit" className="secondary">导入 Notion</button>
          </ActionForm>
        ) : <p className="hint">配置授权页面后可从 Notion 导入素材和个人文风样本。</p>}
        {config.rss && <ActionForm action="import-feed" section="sources"><button className="secondary">读取 RSS</button></ActionForm>}
        {config.x && <ActionForm action="import-x" section="sources"><button className="secondary">读取已配置 X 账号（可能计费）</button></ActionForm>}
      </section>
      <section className="panel">
        <div className="section-head"><h2>已入库</h2><span>{state.sources.length} 条</span></div>
        {state.sources.length ? state.sources.map((source) => <SourceCard key={source.id} source={source} />) : (
          <div className="empty">添加一条真实开发记录，作为第一篇文章的观点来源。</div>
        )}
      </section>
    </div>
  );
}

function HiddenDraft({ draft }: { draft: Draft }) {
  return <><input type="hidden" name="draft" value={draft.id} /><input type="hidden" name="revision" value={draft.revisions.length} /></>;
}

function Drafts({ state, selected, config }: { state: Workspace; selected?: string; config: ReturnType<typeof integrations> }) {
  const draft = state.drafts.find((item) => item.id === selected) ?? (!selected ? state.drafts[0] : undefined);
  const latest = draft?.revisions.at(-1);
  const active = state.rules.find((rule) => rule.id === state.activeRuleId);
  const used = state.rules.find((rule) => rule.id === latest?.styleId);
  const followUps = state.followUps.filter((item) => !item.nextDraftId);
  const followUp = state.followUps.find((item) => item.nextDraftId === draft?.id);
  return (
    <div className="columns">
      <section className="panel">
        <h2>创建稿件</h2>
        <p className="hint">选 1 至 8 条素材，包含至少一条本人观点。</p>
        <ActionForm action="start-draft" section="drafts">
          <label>选题<input name="title" maxLength={160} required /></label>
          <div className="chooser">{state.sources.map((source) => (
            <label className="check" key={source.id}><input type="checkbox" name="source" value={source.id} />
              <span>{source.title}<small>{sourceNames[source.kind]}</small></span>
            </label>
          ))}{!state.sources.length && <Link href="/?tab=sources">前往素材库</Link>}</div>
          {followUps.length > 0 && <label>沿用复盘假设<select name="followUp">
            <option value="">无需关联</option>
            {followUps.map((item) => <option key={item.id} value={item.id}>{item.hypothesis}</option>)}
          </select></label>}
          {active && <p className="hint">当前文风规则：{active.text}</p>}
          {config.model && <label className="check"><input type="checkbox" name="consent" />允许向 OpenAI 发送选题、所选素材（每条前 4,500 字符）、当前文风规则及所选复盘假设。</label>}
          <div className="buttons">
            <button name="mode" value="manual">手工起稿</button>
            {config.model && <button className="secondary" name="mode" value="ai">AI 起稿</button>}
          </div>
        </ActionForm>
        {state.drafts.length > 0 && <div className="list">
          <h2>全部稿件</h2>
          {state.drafts.map((item) => <Link key={item.id} className={draft?.id === item.id ? "selected" : ""} href={`/?tab=drafts&draft=${item.id}`}>
            <span>{item.revisions.at(-1)?.title}</span><span>v{item.revisions.length}</span>
          </Link>)}
        </div>}
      </section>
      <section className="panel">
        {draft && latest ? <DraftRevisionGuard key={`${draft.id}:${draft.revisions.length}`}>
          <div className="section-head"><h2>{latest.title}</h2><span>v{draft.revisions.length} · {latest.approvedAt ? "已审核" : "待审核"}</span></div>
          <details className="evidence">
            <summary>引用素材（{latest.sourceIds.length}）</summary>
            {latest.sourceIds.map((id, index) => {
              const source = state.sources.find((item) => item.id === id);
              if (!source) return null;
              return <details key={id}><summary>[{index + 1}] {source.title} · {sourceNames[source.kind]}</summary>
                <p className="verbatim">{source.text}</p>
                {source.url && <a href={source.url} target="_blank" rel="noreferrer">打开原文 ↗</a>}
              </details>;
            })}
          </details>
          {used && <p className="hint">起稿所用文风版本：{used.text}</p>}
          {followUp && <p className="hint">本篇待验证：{followUp.hypothesis}</p>}
          <ActionForm action="save-draft" section="drafts" editor>
            <HiddenDraft draft={draft} />
            <label>标题<input name="title" defaultValue={latest.title} required maxLength={160} /></label>
            <label>母稿<textarea name="body" defaultValue={latest.body} required maxLength={18000} rows={7} /></label>
            {channels.map((channel) => <label key={channel}>{channelNames[channel]}稿
              <textarea name={channel} defaultValue={latest.variants[channel]} rows={4} maxLength={channel === "wechat" ? 18000 : 3500} />
            </label>)}
            <label>本次改稿理由<textarea name="note" defaultValue={latest.note} maxLength={800} rows={2} /></label>
            <button>保存新版本</button>
          </ActionForm>
          {draft.revisions.length > 1 && <details className="evidence">
            <summary>历史版本（{draft.revisions.length - 1}）</summary>
            {draft.revisions.slice(0, -1).map((entry, index) => <details key={index}>
              <summary>v{index + 1} · {entry.title}</summary>
              <p className="verbatim">{entry.body || "空白起稿"}</p>
              {entry.note && <p className="hint">{entry.note}</p>}
            </details>)}
          </details>}
          <div className="divider" />
          <SavedRevisionOnly>
          {!latest.approvedAt ? (
            <ActionForm action="approve-draft" section="drafts">
              <HiddenDraft draft={draft} />
              <label className="check"><input type="checkbox" name="review" required />我已核对事实、观点归属和三端稿件，可以署名发布。</label>
              <button className="secondary">审核当前版本</button>
            </ActionForm>
          ) : <>
            <h2>发布前准备</h2>
            <p className="hint">下载后由作者在相应平台完成发布。渠道稿的后续修改会生成新版本。</p>
            <div className="buttons">{channels.map((channel) => <a className="button secondary" key={channel}
              href={`/api/export?draft=${draft.id}&revision=${draft.revisions.length}&channel=${channel}`} download>导出 {channelNames[channel]}</a>)}</div>
            {channels.map((channel) => {
              const url = trackingLink(config.productUrl, draft.id, draft.revisions.length, channel);
              return url && <label key={channel}>{channelNames[channel]} 归因链接<input readOnly value={url} /></label>;
            })}
            <ActionForm action="record-publication" section="drafts">
              <HiddenDraft draft={draft} />
              <div className="input-row">
                <label>渠道<select name="channel">{channels.map((channel) => <option key={channel} value={channel}>{channelNames[channel]}</option>)}</select></label>
                <label>实际发布日期<input type="date" name="date" required /></label>
              </div>
              <label>实际发布链接<input type="url" name="url" required maxLength={1500} /></label>
              <button>登记发布</button>
            </ActionForm>
            {latest.note && <ActionForm action="propose-rule" section="voice">
              <HiddenDraft draft={draft} />
              <label>从这次改稿提炼的文风规则<input name="rule" required maxLength={600} /></label>
              <button className="secondary">提交候选规则</button>
            </ActionForm>}
          </>}
          </SavedRevisionOnly>
        </DraftRevisionGuard> : <div className="empty">从素材创建一篇稿件，开始编辑母稿及渠道版本。</div>}
      </section>
    </div>
  );
}

function Analytics({ state, window }: { state: Workspace; window: Window }) {
  const data = metricsByChannel(state, window);
  const measured = state.publications.filter((post) => state.metrics.some((item) => item.publicationId === post.id && item.window === window));
  return (
    <div className="columns">
      <section className="panel">
        <h2>登记实测数据</h2>
        <p className="hint">取相同观察窗口的数据。未取得的数值留空，已核实为零的填 0。</p>
        {!state.publications.length ? <div className="empty">在写作台登记一次实际发布后可录入数据。</div> : (
          <ActionForm action="record-metrics" section="analytics">
            <label>发布记录<select name="post">{state.publications.map((post) => {
              const draft = state.drafts.find((item) => item.id === post.draftId);
              return <option key={post.id} value={post.id}>{channelNames[post.channel]} · {draft?.revisions[post.revision - 1]?.title} · {post.date}</option>;
            })}</select></label>
            <label>观察窗口<select name="window" defaultValue={window}><option value="24h">发布后 24 小时</option><option value="7d">发布后 7 天</option></select></label>
            <div className="input-row">{([["views", "阅读或曝光"], ["clicks", "可追踪点击"], ["trials", "可归因试用"]]).map(([key, label]) => (
              <label key={key}>{label}<input name={key} type="number" min={0} max={1000000000} /></label>
            ))}</div>
            <button>保存数据</button>
          </ActionForm>
        )}
      </section>
      <section className="panel">
        <div className="section-head"><h2>按渠道对照</h2><div className="buttons">
          <Link className={window === "24h" ? "active" : ""} href="/?tab=analytics&window=24h">24 小时</Link>
          <Link className={window === "7d" ? "active" : ""} href="/?tab=analytics&window=7d">7 天</Link>
        </div></div>
        <div className="table-wrap"><table>
          <thead><tr><th scope="col">渠道</th><th scope="col">已发布</th><th scope="col">阅读 / 曝光</th><th scope="col">点击</th><th scope="col">试用</th></tr></thead>
          <tbody>{data.map((row) => <tr key={row.channel}>
            <th scope="row">{channelNames[row.channel]}</th><td>{row.posts}</td>
            {[row.views, row.clicks, row.trials].map((item, index) => <td key={index}>{item.value ?? "—"}<small>{item.count}/{row.posts} 条有数据</small></td>)}
          </tr>)}</tbody>
        </table></div>
        <h2 className="subhead">发布记录</h2>
        {state.publications.map((item) => <div className="entry" key={item.id}>
          <a href={item.url} target="_blank" rel="noreferrer">{channelNames[item.channel]} · {item.date} ↗</a><span>稿件 v{item.revision}</span>
        </div>)}
        {!state.publications.length && <p className="hint">暂无发布数据。</p>}
        {measured.length > 0 && <>
          <div className="divider" />
          <h2>下一篇验证什么</h2>
          <ActionForm action="record-follow-up" section="analytics">
            <input type="hidden" name="window" value={window} />
            <label>依据的发布记录<select name="post">{measured.map((post) => (
              <option key={post.id} value={post.id}>{channelNames[post.channel]} · {post.date} · {state.drafts.find((item) => item.id === post.draftId)?.revisions[post.revision - 1]?.title}</option>
            ))}</select></label>
            <label>观察与待验证假设<textarea name="hypothesis" rows={3} required maxLength={600} /></label>
            <button className="secondary">保存复盘假设</button>
          </ActionForm>
        </>}
      </section>
    </div>
  );
}

function Voice({ state }: { state: Workspace }) {
  const active = state.rules.find((item) => item.id === state.activeRuleId);
  return (
    <div className="columns">
      <section className="panel">
        <h2>当前文风</h2>
        {active ? <>
          <p className="verbatim">{active.text}</p>
          <ActionForm action="activate-rule" section="voice"><button className="secondary">退回基线</button></ActionForm>
        </> : <p className="hint">当前使用基线。创建稿件时仍可选择本人文风样本。</p>}
        <div className="divider" />
        <h2>个人文风样本</h2>
        {state.sources.filter((item) => item.kind === "voice").map((item) => <SourceCard source={item} key={item.id} />)}
        <Link href="/?tab=sources">添加样本或导入 Notion →</Link>
      </section>
      <section className="panel">
        <h2>候选与历史版本</h2>
        {!state.rules.length && <div className="empty">审核带有改稿理由的稿件，即可提交一条候选规则。</div>}
        {state.rules.map((rule) => <article key={rule.id} className="rule">
          <h3>{rule.text}</h3>
          <Link href={`/?tab=drafts&draft=${rule.fromDraft}`}>查看来源稿件（v{rule.fromRevision}）</Link>
          {rule.evaluation ? <>
            <p className="hint">{rule.evaluation.passed ? "评测通过" : "评测未通过"} · {rule.evaluation.note}</p>
            {rule.evaluation.passed && rule.id !== active?.id && (
              <ActionForm action="activate-rule" section="voice">
                <input type="hidden" name="rule" value={rule.id} /><button className="secondary">{rule.approvedAt ? "恢复此版本" : "批准并启用"}</button>
              </ActionForm>
            )}
          </> : (
            <ActionForm action="evaluate-rule" section="voice">
              <input type="hidden" name="rule" value={rule.id} />
              <label>独立评测稿件<select name="fixture" required>
                <option value="">选择另一篇已审核稿件</option>
                {state.drafts.filter((item) => item.id !== rule.fromDraft && item.revisions.at(-1)?.approvedAt).map((item) => (
                  <option key={item.id} value={item.id}>{item.revisions.at(-1)?.title}</option>
                ))}
              </select></label>
              <label>评测结果<select name="result"><option value="fail">未通过</option><option value="pass">通过</option></select></label>
              <label>说明变化及事实核验结果<textarea name="note" required rows={3} maxLength={800} /></label>
              <button className="secondary">保存人工评测</button>
            </ActionForm>
          )}
        </article>)}
      </section>
    </div>
  );
}

type Query = Record<string, string | string[] | undefined>;

export default async function Home({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const workspaceId = await workspaceSession();
  if (!workspaceId) return (
    <main className="login">
      <div className="wordmark"><span className="mark">C</span> Creator OS</div>
      <h1>打开编辑工作台</h1>
      {query.login === "invalid" && <p className="error" role="alert">工作区名称或访问密钥无效。</p>}
      <form action={authenticate}>
        <label>工作区名称<input name="workspace" autoComplete="username" required maxLength={31} /></label>
        <label>访问密钥<input type="password" name="access" autoComplete="current-password" required maxLength={256} /></label>
        <button>进入工作台</button>
      </form>
    </main>
  );
  const state = await readWorkspace(workspaceId);
  const config = integrations(workspaceId);
  const section = Object.keys(sectionNames).find((key) => key === query.tab) as Section | undefined ?? "sources";
  return (
    <WorkspaceFormScope id={workspaceId}>
    <div className="shell">
      <aside>
        <div className="wordmark"><span className="mark">C</span> Creator OS</div>
        <nav aria-label="工作区导航">{Object.entries(sectionNames).map(([key, label]) => (
          <Link key={key} href={`/?tab=${key}`} aria-current={section === key ? "page" : undefined}>{label}</Link>
        ))}</nav>
        <div className="account"><span>{workspaceId}</span><form action={signOut}><button className="secondary">退出</button></form></div>
      </aside>
      <main className="main">
        <header><h1>{sectionNames[section]}</h1></header>
        {typeof query.notice === "string" && <p className="notice" role="status">{query.notice.slice(0, 200)}</p>}
        {section === "sources" && <Sources state={state} config={config} />}
        {section === "drafts" && <Drafts state={state} selected={typeof query.draft === "string" ? query.draft : undefined} config={config} />}
        {section === "analytics" && <Analytics state={state} window={query.window === "7d" ? "7d" : "24h"} />}
        {section === "voice" && <Voice state={state} />}
      </main>
    </div>
    </WorkspaceFormScope>
  );
}
