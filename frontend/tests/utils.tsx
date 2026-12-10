import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from '../src/stores/auth';
import type { Role } from '../src/types';

export const WS_ID = '11111111-1111-4111-8111-111111111111';

export function signIn(role: Role = 'ENGINEER') {
  useAuthStore.setState({
    accessToken: 'test-token',
    status: 'authenticated',
    user: {
      id: 'u1',
      name: 'Test User',
      email: 'test@example.com',
      emailVerifiedAt: '2026-01-01',
      createdAt: '2026-01-01',
    },
    workspaces: [{ id: WS_ID, name: 'Acme', slug: 'acme', role }],
    activeWorkspaceId: WS_ID,
  });
}

export function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

export function renderWithProviders(ui: ReactElement, { route = '/', path = '*' } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route
            path={path}
            element={
              <>
                {ui}
                <LocationProbe />
              </>
            }
          />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
