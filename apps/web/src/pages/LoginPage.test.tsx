import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError, type PublicUser } from '../lib/api';
import { AuthProvider } from '../lib/auth';
import { LoginPage } from './LoginPage';

const user: PublicUser = { id: 'u1', email: 'asha@college.edu', name: 'Asha Rao', role: 'STUDENT' };

/** A client whose auth calls are stubbed; refresh fails so the app starts signed out. */
function stubClient(overrides: Partial<Record<'requestOtp' | 'verifyOtp', unknown>> = {}) {
  const api = new ApiClient({ baseUrl: 'http://api.test', fetchImpl: vi.fn() });
  vi.spyOn(api, 'refresh').mockResolvedValue(null);
  const requestOtp = vi.fn().mockResolvedValue({ ok: true });
  const verifyOtp = vi.fn().mockResolvedValue({ accessToken: 'tok', user });
  vi.spyOn(api, 'requestOtp').mockImplementation(
    (overrides.requestOtp as typeof requestOtp) ?? requestOtp,
  );
  vi.spyOn(api, 'verifyOtp').mockImplementation(
    (overrides.verifyOtp as typeof verifyOtp) ?? verifyOtp,
  );
  return { api, requestOtp, verifyOtp };
}

function renderLogin(api: ApiClient) {
  return render(
    <AuthProvider api={api}>
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('LoginPage', () => {
  it('asks for a code, then signs in with it', async () => {
    const u = userEvent.setup();
    const { api, requestOtp, verifyOtp } = stubClient();
    renderLogin(api);

    await u.type(screen.getByLabelText(/college email/i), 'asha@college.edu');
    await u.click(screen.getByRole('button', { name: /email me a code/i }));
    expect(requestOtp).toHaveBeenCalledWith('asha@college.edu');

    const code = await screen.findByLabelText(/6-digit code/i);
    expect(screen.getByText('asha@college.edu')).toBeTruthy();

    await u.type(code, '123456');
    await u.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() =>
      expect(verifyOtp).toHaveBeenCalledWith({ email: 'asha@college.edu', code: '123456' }),
    );
  });

  it('keeps only digits and caps the code at six', async () => {
    const u = userEvent.setup();
    const { api } = stubClient();
    renderLogin(api);
    await u.type(screen.getByLabelText(/college email/i), 'asha@college.edu');
    await u.click(screen.getByRole('button', { name: /email me a code/i }));

    const code = await screen.findByLabelText(/6-digit code/i);
    await u.type(code, '12ab34-5678');
    expect((code as HTMLInputElement).value).toBe('123456');
  });

  it('asks for a name when the API says the account is new', async () => {
    const u = userEvent.setup();
    const verifyOtp = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(400, 'name_required'))
      .mockResolvedValueOnce({ accessToken: 'tok', user });
    const { api } = stubClient({ verifyOtp });
    renderLogin(api);

    await u.type(screen.getByLabelText(/college email/i), 'asha@college.edu');
    await u.click(screen.getByRole('button', { name: /email me a code/i }));
    await u.type(await screen.findByLabelText(/6-digit code/i), '123456');
    await u.click(screen.getByRole('button', { name: /^sign in$/i }));

    const name = await screen.findByLabelText(/your name/i);
    expect(screen.getByRole('alert').textContent).toMatch(/what should we call you/i);

    await u.type(name, '  Asha Rao  ');
    await u.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() =>
      expect(verifyOtp).toHaveBeenLastCalledWith({
        email: 'asha@college.edu',
        code: '123456',
        name: 'Asha Rao',
      }),
    );
  });

  it('explains a rejected email domain without leaving the email step', async () => {
    const u = userEvent.setup();
    const requestOtp = vi.fn().mockRejectedValue(new ApiError(400, 'email_domain_not_allowed'));
    const { api } = stubClient({ requestOtp });
    renderLogin(api);

    await u.type(screen.getByLabelText(/college email/i), 'someone@gmail.com');
    await u.click(screen.getByRole('button', { name: /email me a code/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/college email/i);
    expect(screen.queryByLabelText(/6-digit code/i)).toBeNull();
  });

  it('shows the cooldown wait from the API', async () => {
    const u = userEvent.setup();
    const requestOtp = vi
      .fn()
      .mockRejectedValue(new ApiError(429, 'resend_cooldown', { retryAfterSeconds: 42 }));
    const { api } = stubClient({ requestOtp });
    renderLogin(api);

    await u.type(screen.getByLabelText(/college email/i), 'asha@college.edu');
    await u.click(screen.getByRole('button', { name: /email me a code/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/42s/);
  });
});
