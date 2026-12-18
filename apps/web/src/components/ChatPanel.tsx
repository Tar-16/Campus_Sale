import { type InfiniteData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import { type Conversation, type Message, chatErrorMessage, formatMessageTime } from '../lib/trust';
import { Button, FormError } from './ui';

type Page = { items: Message[]; nextCursor: string | null };
type Pages = InfiniteData<Page, string | undefined>;

/** Matches the API's default CHAT_MESSAGE_MAX_LENGTH. */
const MAX_LENGTH = 2000;

/** Adds a message to the newest page unless it is already there (by id). */
function withMessage(data: Pages | undefined, m: Message): Pages | undefined {
  if (!data) return data;
  if (data.pages.some((p) => p.items.some((x) => x.id === m.id))) return data;
  const [first, ...rest] = data.pages;
  return { ...data, pages: [{ ...first!, items: [m, ...first!.items] }, ...rest] };
}

/**
 * One conversation: history (paged backwards with "Load earlier"), live
 * messages from the socket, and a composer that sends over the socket when it
 * is connected and over REST when it is not.
 */
export function ChatPanel({ conversation }: { conversation: Conversation }) {
  const { api, user } = useAuth();
  const { socket, connected } = useRealtime();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const id = conversation.id;
  const key = ['messages', id];

  const history = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => api.messages(id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const markRead = useCallback(() => {
    void api
      .markConversationRead(id)
      .then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }))
      .catch(() => {});
  }, [api, id, queryClient]);

  const add = useCallback(
    (m: Message) => queryClient.setQueryData<Pages>(['messages', id], (d) => withMessage(d, m)),
    [queryClient, id],
  );

  useEffect(markRead, [markRead]);

  // Join the room while this panel is open (and again after a reconnect).
  useEffect(() => {
    if (!socket || !connected) return;
    socket.emit('conversation:join', { conversationId: id }, () => {});
    const onMessage = (m: Message) => {
      if (m.conversationId !== id) return;
      add(m);
      if (m.senderId !== user?.id) markRead();
    };
    socket.on('message:new', onMessage);
    return () => {
      socket.off('message:new', onMessage);
      socket.emit('conversation:leave', { conversationId: id });
    };
  }, [socket, connected, id, add, markRead, user?.id]);

  const messages = history.data ? history.data.pages.flatMap((p) => p.items).reverse() : [];
  const newestId = messages.at(-1)?.id;
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [newestId]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      let message: Message;
      if (socket && connected) {
        const res = (await socket
          .timeout(8000)
          .emitWithAck('message:send', { conversationId: id, body })) as
          { ok: true; message: Message } | { ok: false; error: string };
        if (!res.ok) throw new ApiError(400, res.error);
        message = res.message;
      } else {
        message = (await api.sendMessage(id, body)).message;
      }
      add(message);
      setDraft('');
    } catch (err) {
      setError(chatErrorMessage(err instanceof ApiError ? err.code : 'unknown'));
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label={`Chat with ${conversation.otherParty.name}`}
      className="flex h-[min(70dvh,40rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-4" aria-live="polite">
        {history.hasNextPage ? (
          <div className="flex justify-center">
            <Button
              variant="ghost"
              disabled={history.isFetchingNextPage}
              onClick={() => void history.fetchNextPage()}
            >
              {history.isFetchingNextPage ? 'Loading…' : 'Load earlier messages'}
            </Button>
          </div>
        ) : null}
        {history.isPending ? (
          <div role="status" className="space-y-2">
            <span className="sr-only">Loading messages…</span>
            {['w-1/2', 'ml-auto w-2/5', 'w-3/5'].map((shape) => (
              <div
                key={shape}
                aria-hidden="true"
                className={`h-11 animate-pulse rounded-2xl bg-slate-200 ${shape}`}
              />
            ))}
          </div>
        ) : history.isError ? (
          <div className="space-y-2 py-6 text-center text-sm text-rose-700">
            <p>Could not load messages.</p>
            <Button variant="secondary" size="sm" onClick={() => void history.refetch()}>
              Try again
            </Button>
          </div>
        ) : messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">
            No messages yet. Say hello to {conversation.otherParty.name}.
          </p>
        ) : (
          <ol className="space-y-2">
            {messages.map((m) => {
              const mine = m.senderId === user?.id;
              return (
                <li key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${
                      mine ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-900'
                    }`}
                  >
                    <span className="sr-only">{mine ? 'You' : conversation.otherParty.name}: </span>
                    <p className="break-words whitespace-pre-line">{m.body}</p>
                    <p
                      className={`mt-0.5 text-[11px] ${mine ? 'text-white/75' : 'text-slate-500'}`}
                    >
                      {formatMessageTime(m.createdAt)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div ref={bottom} />
      </div>

      <form onSubmit={(e) => void send(e)} className="space-y-2 border-t border-slate-200 p-3">
        <FormError>{error}</FormError>
        <div className="flex items-end gap-2">
          <label htmlFor={`draft-${id}`} className="sr-only">
            Message
          </label>
          <textarea
            id={`draft-${id}`}
            rows={1}
            value={draft}
            maxLength={MAX_LENGTH}
            placeholder="Write a message"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a new line.
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            className="max-h-32 min-h-11 flex-1 resize-y rounded-xl border border-slate-300 px-3.5 py-2.5 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
          />
          <Button type="submit" disabled={sending || draft.trim() === ''}>
            Send
          </Button>
        </div>
      </form>
    </section>
  );
}
