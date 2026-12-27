import { useCallback, useRef, useState } from "react";
import { remoteId, useShared } from "../lib/shared";
import { currentShopId } from "../lib/shops";
import { identity } from "../lib/insights";
import { routeQuestion, type DetailLink } from "./insight-panel";
import type { Lookup } from "../lib/store-questions";
import type { Page, Thread } from "./history-drawer";

export type Message = {
  id: string;
  q: string;
  private?: boolean;
  lookup?: Lookup;
  links?: DetailLink[];
  answer?: string;
  article?: string;
  error?: string;
};
type Session = { viewer: string; nonce: string };
type Loaded = Thread & { scope?: string; messages: Message[] };
type Request = (body: object) => Promise<Response>;
async function call<T>(request: Request, s: Session, body: object): Promise<T> {
  const response = await request({
    ...body,
    ...s,
    local: remoteId ? undefined : currentShopId,
  });
  if (!response.ok) throw Error(String(response.status));
  return response.json();
}
export function useThreads(
  request: Request,
  replace: (messages: Message[]) => void,
  bind: (nonce: string, scope?: string) => void,
) {
  const current = useRef<Session | null>(null);
  const [thread, show] = useState<Thread>(),
    [drawer, display] = useState(false),
    [warning, warn] = useState(""),
    [loading, wait] = useState(false);
  const [available, enable] = useState(false);
  const last = useRef<{ viewer: string; id?: string } | null>(null);
  const invalidate = useCallback(() => {
    if (!current.current) return;
    current.current = null;
    show(undefined);
    display(false);
    replace([]);
    enable(false);
    warn("");
    wait(false);
  }, [replace]);
  const resume = useCallback(
    async (s: Session, id: string) => {
      const data = await call<Loaded>(request, s, { thread: "open", id });
      if (s !== current.current || document.hidden) return;
      if (data.messages.some((m) => m.private)) {
        if (!data.scope) throw Error();
        identity();
        bind(s.nonce, data.scope);
      }
      let previous: Lookup | undefined;
      const messages = data.messages.map((m) => {
        const parsed = m.private ? routeQuestion(m.q, previous) : null;
        previous =
          parsed && typeof parsed === "object" && "kind" in parsed
            ? parsed
            : undefined;
        return {
          ...m,
          lookup: previous,
          links: m.links?.map((l) => ({ ...l, scope: data.scope! })),
          error: m.answer ? undefined : "回答が未保存です。再度質問できます。",
        };
      });
      last.current = { viewer: s.viewer, id };
      show({
        id,
        title: data.title,
        updated: data.updated,
        revision: data.revision,
      });
      replace(messages);
      warn("");
      display(false);
    },
    [request, replace, bind],
  );
  const connect = useCallback(
    async (viewer?: string) => {
      if (current.current?.viewer === viewer) return;
      invalidate();
      if (!viewer || document.hidden) return;
      const s = { viewer, nonce: crypto.randomUUID() };
      current.current = s;
      bind(s.nonce);
      enable(true);
      wait(true);
      try {
        const id =
          last.current?.viewer === viewer
            ? last.current.id
            : (
                await call<Page>(request, s, {
                  thread: "list",
                  search: "",
                  offset: 0,
                })
              ).threads[0]?.id;
        if (id && current.current === s) await resume(s, id);
      } catch {
        if (current.current === s)
          warn("履歴を開けません。履歴からもう一度お試しください。");
      } finally {
        if (current.current === s) wait(false);
      }
    },
    [invalidate, request, resume, bind],
  );
  function fresh() {
    if (current.current) last.current = { viewer: current.current.viewer };
    replace([]);
    show(undefined);
    display(false);
    warn("");
  }
  async function modify(t: Thread, title?: string) {
    const s = current.current!;
    const result = await call<Thread>(request, s, {
      thread: title ? "rename" : "delete",
      id: t.id,
      revision: t.revision,
      title,
    });
    if (s !== current.current) return;
    if (thread?.id === t.id) {
      if (title) show(result);
      else {
        fresh();
        display(true);
      }
    }
  }
  function begin(m: Message) {
    const s = current.current;
    const id = thread?.id ?? crypto.randomUUID();
    let revision = thread?.revision ?? 0;
    let failed = false;
    async function write(message: Message) {
      if (!s || failed) return;
      try {
        const result = await call<Thread>(request, s, {
          thread: "save",
          id,
          revision,
          message: {
            ...message,
            lookup: undefined,
            links: message.links?.map(({ target, version }) => ({
              target,
              version,
            })),
          },
        });
        revision = result.revision;
        if (current.current === s) {
          last.current = { viewer: s.viewer, id };
          show(result);
          warn("");
        }
      } catch (e) {
        failed = true;
        if (current.current === s)
          warn(
            e instanceof Error && e.message === "413"
              ? "保存上限です。履歴を整理するか新しいチャットを開いてください。"
              : "この投稿は未保存です。接続と権限を確認し、履歴を開き直してください。",
          );
      }
    }
    // Never persist a staff approval code. Only successful analytics are saved.
    let pending = m.private ? Promise.resolve() : write(m);
    return {
      start() {
        pending = write(m);
      },
      finish: async (result?: Partial<Message>) => {
        await pending;
        if (result?.answer) await write({ ...m, ...result });
      },
    };
  }
  const shop = useShared((x) => x.active?.name);
  return {
    thread,
    drawer,
    display,
    warning,
    loading,
    available,
    connect,
    invalidate,
    begin,
    fresh,
    shop: remoteId ? (shop ?? "共有店舗") : "個人用",
    load: async (search: string, offset: number) => {
      const s = current.current;
      if (!s) throw Error();
      const page = await call<Page & { scope?: string }>(request, s, {
        thread: "list",
        search,
        offset,
      });
      if (s !== current.current || document.hidden) throw Error();
      if (page.scope) {
        identity();
        bind(s.nonce, page.scope);
      }
      return page;
    },
    select: async (id?: string) =>
      id ? resume(current.current!, id) : fresh(),
    modify,
  };
}
