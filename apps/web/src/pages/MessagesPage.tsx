import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ChatPanel } from '../components/ChatPanel';
import { LinesSkeleton, PanelsSkeleton } from '../components/skeletons';
import {
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  Page,
  PageHeader,
  TextLink,
} from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatAge } from '../lib/listings';

/** The inbox: every conversation the user is in, most recently active first. */
export function MessagesPage() {
  const { api } = useAuth();
  const conversations = useQuery({
    queryKey: ['conversations'],
    queryFn: () => api.conversations(),
  });

  return (
    <Page width="reading">
      <PageHeader title="Messages" />
      {conversations.isPending ? (
        <LinesSkeleton label="Loading conversations…" />
      ) : conversations.isError ? (
        <ErrorState title="Could not load your messages" onRetry={conversations.refetch} />
      ) : conversations.data.items.length === 0 ? (
        <EmptyState
          title="No conversations yet"
          action={<ButtonLink to="/">Browse listings</ButtonLink>}
        >
          Ask a seller about a listing, or message the other side of an order.
        </EmptyState>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <ul className="divide-y divide-slate-100">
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
        </Card>
      )}
    </Page>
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

  if (conversation.isPending) {
    return (
      <Page width="reading">
        <PanelsSkeleton label="Loading conversation…" count={1} />
      </Page>
    );
  }
  if (conversation.isError) {
    return (
      <EmptyState
        title="Conversation not found"
        action={<ButtonLink to="/messages">Back to messages</ButtonLink>}
      />
    );
  }
  const c = conversation.data.conversation;
  return (
    <Page width="reading">
      <PageHeader
        title={c.otherParty.name}
        back={{ to: '/messages', label: 'Messages' }}
        description={
          c.orderId ? (
            <TextLink to={`/orders/${c.orderId}`}>Order: {c.listing.title}</TextLink>
          ) : (
            <TextLink to={`/listings/${c.listing.id}`}>{c.listing.title}</TextLink>
          )
        }
      />
      <ChatPanel conversation={c} />
    </Page>
  );
}
