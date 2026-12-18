import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { Socket } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import { stubApi } from '../test/render';
import { AuthProvider, useAuth } from './auth';
import { RealtimeProvider, useRealtime } from './realtime';

/** Just enough of a socket.io client to drive the provider from a test. */
class FakeSocket {
  handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  connect = vi.fn(() => this);
  disconnect = vi.fn(() => this);
  on(event: string, fn: (...args: unknown[]) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  }
  removeAllListeners() {
    this.handlers.clear();
    return this;
  }
  fire(event: string, ...args: unknown[]) {
    for (const fn of this.handlers.get(event) ?? []) fn(...args);
  }
}

function Probe() {
  const { connected } = useRealtime();
  const { status } = useAuth();
  return (
    <p>
      {status} {connected ? 'live' : 'offline'}
    </p>
  );
}

function setup() {
  const api = stubApi();
  const socket = new FakeSocket();
  const tokens: (string | null)[] = [];
  const createSocket = (getToken: () => string | null) => {
    tokens.push(getToken());
    return socket as unknown as Socket;
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider api={api}>
        <RealtimeProvider createSocket={createSocket}>
          <Probe />
        </RealtimeProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { api, socket };
}

describe('RealtimeProvider', () => {
  it('connects once signed in and reports the connection', async () => {
    const { socket } = setup();
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(1));
    act(() => socket.fire('connect'));
    expect(await screen.findByText('signedIn live')).toBeTruthy();
  });

  it('on an expired token: refreshes, then reconnects', async () => {
    const { api, socket } = setup();
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(1));
    const refresh = vi.mocked(api.refresh);
    const before = refresh.mock.calls.length;

    act(() => socket.fire('connect_error', new Error('token_expired')));
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(2));
    expect(refresh.mock.calls.length).toBe(before + 1);

    act(() => socket.fire('auth_expired'));
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(3));
  });

  it('on a ban: signs out and drops the socket', async () => {
    const { socket } = setup();
    await waitFor(() => expect(socket.connect).toHaveBeenCalledTimes(1));
    act(() => socket.fire('account_banned'));
    expect(await screen.findByText('signedOut offline')).toBeTruthy();
    expect(socket.disconnect).toHaveBeenCalled();
  });
});
