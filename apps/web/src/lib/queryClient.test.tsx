import { QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '../components/Toaster';
import { createQueryClient } from './queryClient';
import { dismissToast, toastStore } from './toast';

afterEach(() => {
  vi.useRealTimers();
  act(() => toastStore.getSnapshot().forEach((t) => dismissToast(t.id)));
});

const fail = () => Promise.reject(new Error('offline'));

function Save({ errorToast }: { errorToast?: string }) {
  const save = useMutation({ mutationFn: fail, meta: { errorToast } });
  return <button onClick={() => save.mutate()}>{save.isError ? 'failed' : 'save'}</button>;
}

function show(ui: React.ReactNode, client = createQueryClient()) {
  render(
    <QueryClientProvider client={client}>
      {ui}
      <Toaster />
    </QueryClientProvider>,
  );
  return client;
}

describe('error toasts', () => {
  it('reports a failed action that asked for one, once, until dismissed', async () => {
    show(<Save errorToast="Could not save." />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText('Could not save.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'failed' }));
    await screen.findByRole('button', { name: 'failed' });
    expect(screen.getAllByText('Could not save.')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Could not save.')).toBeNull();
  });

  it('goes away by itself', async () => {
    vi.useFakeTimers();
    show(<Save errorToast="Could not save." />);
    fireEvent.click(screen.getByRole('button'));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByText('Could not save.')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(screen.queryByText('Could not save.')).toBeNull();
  });

  it('leaves a failure alone when the page shows it itself', async () => {
    show(<Save />);
    fireEvent.click(screen.getByRole('button'));
    await screen.findByRole('button', { name: 'failed' });
    expect(screen.getByRole('region', { name: 'Errors' }).childElementCount).toBe(0);
  });

  it('says so when a refresh fails over data already on screen, but not on a first load', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('old')
      .mockImplementation(fail);
    const First = () => <p>{useQuery({ queryKey: ['first'], queryFn: fail }).status}</p>;
    const Data = () => <p>{useQuery({ queryKey: ['data'], queryFn: load }).data}</p>;
    const client = show(
      <>
        <First />
        <Data />
      </>,
    );
    await screen.findByText('old');
    await screen.findByText('error');
    expect(screen.getByRole('region', { name: 'Errors' }).childElementCount).toBe(0);

    await act(() => client.invalidateQueries({ queryKey: ['data'] }));
    expect(await screen.findByText(/could not refresh/i)).toBeTruthy();
    expect(screen.getByText('old')).toBeTruthy();
  });
});
