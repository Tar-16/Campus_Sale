import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import type { Conversation, Message } from '../lib/trust';
import { renderPage, stubApi, testUser } from '../test/render';
import { ChatPanel } from './ChatPanel';

const conversation: Conversation = {
  id: 'c1',
  kind: 'LISTING',
  orderId: null,
  listing: { id: 'l1', title: 'Cycle', coverImageUrl: null },
  buyer: { id: testUser.id, name: testUser.name },
  seller: { id: 'u2', name: 'Rohan Mehta' },
  otherParty: { id: 'u2', name: 'Rohan Mehta' },
  viewerRole: 'buyer',
  lastMessage: null,
  createdAt: new Date().toISOString(),
};

const msg = (id: string, body: string, senderId: string, minutesAgo: number): Message => ({
  id,
  conversationId: 'c1',
  senderId,
  body,
  createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
});

describe('ChatPanel', () => {
  it('shows history oldest first, loads earlier pages, and marks the conversation read', async () => {
    const api = stubApi();
    const messages = vi
      .spyOn(api, 'messages')
      .mockResolvedValueOnce({
        items: [msg('m3', 'Yes, still here', 'u2', 1), msg('m2', 'Is it available?', 'u1', 2)],
        nextCursor: 'cur',
      })
      .mockResolvedValueOnce({ items: [msg('m1', 'Hi', 'u1', 3)], nextCursor: null });
    const read = vi.spyOn(api, 'markConversationRead').mockResolvedValue(undefined);
    const u = userEvent.setup();
    renderPage(<ChatPanel conversation={conversation} />, { api });

    await screen.findByText('Yes, still here');
    const texts = () => screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(texts()[0]).toContain('Is it available?');
    expect(texts()[1]).toContain('Yes, still here');
    expect(read).toHaveBeenCalledWith('c1');

    await u.click(screen.getByRole('button', { name: 'Load earlier messages' }));
    await screen.findByText('Hi');
    expect(messages).toHaveBeenLastCalledWith('c1', 'cur');
    expect(texts()[0]).toContain('Hi');
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).toBeNull();
  });

  it('sends over REST when there is no socket, and shows the new message', async () => {
    const api = stubApi();
    vi.spyOn(api, 'messages').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(api, 'markConversationRead').mockResolvedValue(undefined);
    const send = vi
      .spyOn(api, 'sendMessage')
      .mockResolvedValue({ message: msg('m9', 'Can we meet at 5?', testUser.id, 0) });
    const u = userEvent.setup();
    renderPage(<ChatPanel conversation={conversation} />, { api });

    await screen.findByText(/No messages yet/);
    await u.type(screen.getByLabelText('Message'), 'Can we meet at 5?{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalledWith('c1', 'Can we meet at 5?'));
    expect(await screen.findByText('Can we meet at 5?')).toBeTruthy();
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
  });

  it('explains a rate limit and keeps the draft', async () => {
    const api = stubApi();
    vi.spyOn(api, 'messages').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(api, 'markConversationRead').mockResolvedValue(undefined);
    vi.spyOn(api, 'sendMessage').mockRejectedValue(new ApiError(429, 'rate_limited'));
    const u = userEvent.setup();
    renderPage(<ChatPanel conversation={conversation} />, { api });

    await screen.findByText(/No messages yet/);
    await u.type(screen.getByLabelText('Message'), 'hello');
    await u.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/too quickly/);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('hello');
  });
});
