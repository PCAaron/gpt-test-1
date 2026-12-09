"use client";

import { createContext, useContext, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode } from "react";
import { mutate } from "./actions";

const WorkspaceForm = createContext("");
const DraftDirty = createContext(false);
const subscribeReady = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function WorkspaceFormScope({ id, children }: { id: string; children: ReactNode }) {
  return <WorkspaceForm.Provider value={id}>{children}</WorkspaceForm.Provider>;
}

export function DraftRevisionGuard({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  return (
    <DraftDirty.Provider value={dirty}>
      <div onChange={(event) => {
        if (event.target instanceof Element && event.target.closest("form[data-draft-editor]")) setDirty(true);
      }}>
        {children}
      </div>
    </DraftDirty.Provider>
  );
}

export function SavedRevisionOnly({ children }: { children: ReactNode }) {
  const dirty = useContext(DraftDirty);
  return dirty ? <p className="hint" role="status">请先保存编辑，再审核或导出。</p> : children;
}

export function ActionForm({
  children, action, section, editor = false,
}: {
  children: ReactNode;
  action: string;
  section: string;
  editor?: boolean;
}) {
  const workspace = useContext(WorkspaceForm);
  const ready = useSyncExternalStore(subscribeReady, clientReady, serverReady);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const fields = new FormData(event.currentTarget, button);
    setError("");
    startTransition(async () => {
      setError(await mutate(fields));
    });
  }

  return (
    <form method="post" onSubmit={handleSubmit} data-draft-editor={editor ? "" : undefined}>
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="section" value={section} />
      <fieldset disabled={!ready || pending} aria-busy={pending}>{children}</fieldset>
      {pending && <p className="hint" role="status">正在处理…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
