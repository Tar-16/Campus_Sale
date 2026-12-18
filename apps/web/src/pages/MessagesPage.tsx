import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ChatPanel } from '../components/ChatPanel';
import { EmptyState, Loading } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';

const backLink =
  'inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white';

/** The inbox: every conversation the user is in, most recently active first. */
export function MessagesPage() {
  const { api } = useAuth();
  const conversations = useQuery({
    queryKey: ['conversations'],
    queryFn: () => api.conversations(),
  });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Messages</h1>
      {conversations.isPending ? (
        <Loading label="Loading conversations…" />
      ) : conversations.isError ? (
        <EmptyState title="Could not load your messages" />
      ) : conversations.data.items.length === 0 ? (
        <EmptyState
          title="No conversations yet"
          action={
            <Link to="/" className={backLink}>
              Browse listings
            </Link>
          }
        >
          Ask a seller about a listing, or message the other side of an order.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {conversations.data.items.map((c) => (
            <li key={c.id}>
              <Link
                to={`/messages/${c.id}`}
                className="block px-4 py-3 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {c.otherParty.name}
                    <span className="font-normal text-slate-500"> · {c.listing.title}</span>
                  </p>
                  {c.lastMessage ? (
                    <span className="shrink-0 text-xs text-slate-500">
                      {formatAge(c.lastMessage.createdAt)}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-sm text-slate-600">
                  {c.kind === 'ORDER' ? 'Order chat' : 'About the listing'}
                  {c.lastMessage ? ` — ${c.lastMessage.body}` : ''}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One conversation, full page. */
export function ConversationPage() {
  const { id = '' } = useParams();
  const { api } = useAuth();
  const conversation = useQuery({
    queryKey: ['conversation', id],
    queryFn: () => api.conversation(id),
    enabled: id !== '',
  });

  if (conversation.isPending) return <Loading label="Loading conversation…" />;
  if (conversation.isError) {
    return (
      <EmptyState
        title="Conversation not found"
        action={
          <Link to="/messages" className={backLink}>
            Back to messages
          </Link>
        }
      />
    );
  }
  const c = conversation.data.conversation;
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <Link to="/messages" className="text-sm font-medium text-brand-700 hover:underline">
        ← Messages
      </Link>
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">{c.otherParty.name}</h1>
        <p className="text-sm text-slate-600">
          {c.orderId ? (
            <Link to={`/orders/${c.orderId}`} className="text-brand-700 hover:underline">
              Order: {c.listing.title}
            </Link>
          ) : (
            <Link to={`/listings/${c.listing.id}`} className="text-brand-700 hover:underline">
              {c.listing.title}
            </Link>
          )}
        </p>
      </div>
      <ChatPanel conversation={c} />
    </div>
  );
}
