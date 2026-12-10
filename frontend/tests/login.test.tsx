import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LoginPage } from '../src/pages/auth/LoginPage';
import { authApi } from '../src/services/endpoints';
import { ApiError } from '../src/services/api';
import { useAuthStore } from '../src/stores/auth';
import { renderWithProviders } from './utils';

vi.mock('../src/services/endpoints', () => ({
  authApi: { login: vi.fn(), me: vi.fn() },
}));

describe('LoginPage', () => {
  beforeEach(() => {
    vi.mocked(authApi.login).mockReset();
    vi.mocked(authApi.me).mockReset();
    useAuthStore.setState({
      accessToken: null,
      user: null,
      workspaces: [],
      activeWorkspaceId: null,
      status: 'anonymous',
    });
  });

  it('validates input before calling the API', async () => {
    renderWithProviders(<LoginPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('signs in, keeps the token in memory, and redirects to the requested page', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ accessToken: 'jwt', user: {} as never });
    vi.mocked(authApi.me).mockResolvedValue({
      user: {
        id: 'u1',
        name: 'Ann',
        email: 'ann@example.com',
        emailVerifiedAt: null,
        createdAt: '',
      },
      workspaces: [{ id: 'w1', name: 'Acme', slug: 'acme', role: 'ADMIN' }],
    });
    renderWithProviders(<LoginPage />, { route: '/login?next=/incidents', path: '/login' });

    await userEvent.type(screen.getByLabelText('Email'), 'ann@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/incidents'));
    expect(authApi.login).toHaveBeenCalledWith({
      email: 'ann@example.com',
      password: 'secret-password',
    });
    expect(useAuthStore.getState()).toMatchObject({
      accessToken: 'jwt',
      status: 'authenticated',
      activeWorkspaceId: 'w1',
    });
    expect(localStorage.getItem('opshub.accessToken')).toBeNull();
  });

  it('ignores open-redirect attempts in ?next', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ accessToken: 'jwt', user: {} as never });
    vi.mocked(authApi.me).mockResolvedValue({
      user: {} as never,
      workspaces: [{ id: 'w1', name: 'A', slug: 'a', role: 'ADMIN' }],
    });
    renderWithProviders(<LoginPage />, { route: '/login?next=//evil.example.com', path: '/login' });
    await userEvent.type(screen.getByLabelText('Email'), 'ann@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/dashboard'));
  });

  it('shows the server error on failed login', async () => {
    vi.mocked(authApi.login).mockRejectedValue(
      new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password'),
    );
    renderWithProviders(<LoginPage />);
    await userEvent.type(screen.getByLabelText('Email'), 'ann@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});
