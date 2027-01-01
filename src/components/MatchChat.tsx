import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { MessagesSquare, Send, X, ArrowDown } from "lucide-react";
import type { ChatMessage, Player } from "../shared";
import type { Connection } from "./useMatchState";
import Avatar from "./Avatar";

function combine(old: ChatMessage[], incoming: ChatMessage[]) {
  const map = new Map(old.map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.id - b.id);
}
const clock = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
});

export default function MatchChat({
  gameId,
  uid,
  players,
  connected,
  connection,
}: {
  gameId: string;
  uid: string;
  players: Player[];
  connected: boolean;
  connection: Connection;
}) {
  const url = "/api/chat/" + gameId;
  const key = "chat-read:" + uid;
  const [read, mark] = useState(() => {
    try {
      const saved = localStorage.getItem(key)?.split(":");
      return saved?.[0] === gameId ? Number(saved[1]) || 0 : 0;
    } catch {
      return 0;
    }
  });
  const [messages, set] = useState<ChatMessage[]>([]);
  const [draft, write] = useState("");
  const [pending, sending] = useState(false);
  const [error, fail] = useState("");
  const [loading, status] = useState("loading");
  const [attempt, retry] = useState(0);
  const [desktop, wide] = useState(false);
  const [open, show] = useState(false);
  const [above, scrolled] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const visible = desktop || open;
  const unread = messages.filter((m) => m.id > read && m.userId !== uid).length;
  const last = messages.at(-1)?.id ?? 0;
  useEffect(() => {
    const media = matchMedia("(min-width: 1024px)");
    const update = () => {
      wide(media.matches);
      show(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const socket = connection.current;
    if (!socket || !connected) return;
    const controller = new AbortController();
    function receive(m: ChatMessage) {
      if (m.gameId === gameId) set((old) => combine(old, [m]));
    }
    socket.on("chat:message", receive);
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const rows: ChatMessage[] = await res.json();
        if (!controller.signal.aborted) {
          set((old) => combine(old, rows));
          status("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) status("failed");
      });
    return () => {
      controller.abort();
      socket.off("chat:message", receive);
    };
  }, [gameId, connection, connected, url, attempt]);
  useLayoutEffect(() => {
    if (open && !desktop) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open, desktop]);
  useLayoutEffect(() => {
    if (!visible || above || !log.current) return;
    log.current.scrollTop = log.current.scrollHeight;
    function seen() {
      if (document.hidden || !last || last <= read) return;
      mark(last);
      try {
        localStorage.setItem(key, gameId + ":" + last);
      } catch {}
    }
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [visible, above, last, read, key, gameId, desktop, loading]);
  async function send() {
    const value = draft.trim();
    if (!value || pending || !connected) return;
    sending(true);
    fail("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "X-Kozel": "1", "Content-Type": "application/json" },
        body: JSON.stringify(value),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        fail(
          res.status === 429
            ? "Слишком часто. Попробуйте чуть позже."
            : "Не удалось отправить",
        );
        return;
      }
      const m: ChatMessage = await res.json();
      set((old) => combine(old, [m]));
      write("");
      scrolled(false);
    } catch {
      fail("Проверьте соединение");
    } finally {
      sending(false);
      input.current?.focus();
    }
  }
  const panel = (
    <section className="match-chat" aria-label="Чат партии">
      <div className="chat-head">
        <MessagesSquare size={20} />
        Чат партии
        {!desktop && (
          <button
            className="plain"
            aria-label="Закрыть чат"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        )}
      </div>
      <div className="chat-body">
        <div
          ref={log}
          className="chat-log"
          role="log"
          aria-label="Сообщения"
          onScroll={(e) => {
            const el = e.currentTarget;
            scrolled(el.scrollHeight - el.scrollTop - el.clientHeight > 24);
          }}
        >
          {!messages.length && (
            <div className="chat-empty">
              <MessagesSquare size={32} />
              {loading === "loading" ? "Загружаем чат…" : "Начните разговор"}
              <small>История хранится до выхода в лобби</small>
            </div>
          )}
          {messages.map((m) => {
            const author = players.find((p) => p.id === m.userId);
            return (
              <div key={m.id} className="chat-line" data-own={uid === m.userId}>
                {author && <Avatar user={author} />}
                <div>
                  <div className="chat-by">
                    <strong>
                      {uid === m.userId ? "Вы" : (author?.nickname ?? "Игрок")}
                    </strong>
                    <time dateTime={m.createdAt}>
                      {clock.format(new Date(m.createdAt))}
                    </time>
                  </div>
                  <div className="chat-text">{m.text}</div>
                </div>
              </div>
            );
          })}
        </div>
        {above && (
          <button
            className="chat-down"
            aria-label="К последнему сообщению"
            onClick={() => scrolled(false)}
          >
            <ArrowDown size={16} />
            {unread || null}
          </button>
        )}
      </div>
      {loading === "failed" && (
        <button onClick={() => retry((n) => n + 1)}>
          Загрузить историю ещё раз
        </button>
      )}
      {(!connected || error) && (
        <small role="status">
          {connected ? error : "Восстанавливаем соединение…"}
        </small>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          ref={input}
          placeholder="Сообщение…"
          aria-label="Сообщение"
          autoComplete="off"
          maxLength={500}
          value={draft}
          readOnly={pending}
          onChange={(e) => write(e.target.value)}
        />
        <button
          className="primary"
          aria-label="Отправить сообщение"
          disabled={!connected || pending || !draft.trim()}
        >
          <Send size={18} />
        </button>
      </form>
    </section>
  );
  if (desktop) return <aside className="chat-side">{panel}</aside>;
  return (
    <>
      <button
        className="chat-launch"
        aria-label={
          unread ? "Открыть чат, непрочитанных " + unread : "Открыть чат"
        }
        onClick={() => {
          scrolled(false);
          show(true);
        }}
      >
        <MessagesSquare size={22} />
        {unread > 0 && <b>{unread}</b>}
      </button>
      <dialog
        className="chat-dialog"
        ref={dialog}
        onClose={() => show(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        {panel}
      </dialog>
    </>
  );
}
