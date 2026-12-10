import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IncidentsPage } from '../src/pages/IncidentsPage';
import { DashboardPage } from '../src/pages/DashboardPage';
import { catalogApi, governanceApi, incidentApi, workspaceApi } from '../src/services/endpoints';
import type { Incident } from '../src/types';
import { renderWithProviders, signIn } from './utils';

vi.mock('../src/services/endpoints', () => ({
  incidentApi: { list: vi.fn(), create: vi.fn() },
  catalogApi: { services: vi.fn(), teams: vi.fn() },
  workspaceApi: { current: vi.fn() },
  governanceApi: { dashboard: vi.fn() },
}));

const incident = (over: Partial<Incident>): Incident => ({
  id: 'i1',
  number: 1,
  title: 'Payment API down',
  description: '',
  severity: 'P1',
  status: 'OPEN',
  serviceId: null,
  teamId: null,
  assigneeId: null,
  createdById: 'u1',
  tags: [],
  acknowledgedAt: null,
  resolvedAt: null,
  closedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  service: null,
  team: null,
  assignee: null,
  createdBy: null,
  ...over,
});

const page = (data: Incident[]) => ({
  data,
  meta: { page: 1, limit: 20, total: data.length, totalPages: 1 },
});

function permissions(list: string[]) {
  vi.mocked(workspaceApi.current).mockResolvedValue({
    id: 'w',
    name: 'Acme',
    slug: 'acme',
    role: 'ENGINEER',
    permissions: list,
  });
}

describe('IncidentsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signIn();
    vi.mocked(catalogApi.services).mockResolvedValue([
      {
        id: 's1',
        name: 'Payment API',
        description: null,
        status: 'DOWN',
        ownerTeam: null,
        ownerTeamId: null,
        activeIncidents: 1,
      },
    ]);
    vi.mocked(catalogApi.teams).mockResolvedValue([]);
    vi.mocked(incidentApi.list).mockResolvedValue(
      page([
        incident({}),
        incident({ id: 'i2', number: 2, title: 'Slow login', severity: 'P3', status: 'RESOLVED' }),
      ]),
    );
  });

  it('lists incidents with severity and status', async () => {
    permissions(['incident:read']);
    renderWithProviders(<IncidentsPage />);
    const list = await screen.findByRole('list', { name: 'Incidents' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText('Payment API down')).toBeInTheDocument();
    expect(within(list).getByText('INC-2')).toBeInTheDocument();
  });

  it('applies status and severity filters via the API and the URL', async () => {
    permissions(['incident:read']);
    renderWithProviders(<IncidentsPage />, { route: '/incidents', path: '/incidents' });
    await screen.findByRole('list', { name: 'Incidents' });

    await userEvent.click(screen.getByRole('button', { name: 'Investigating' }));
    await userEvent.click(screen.getByRole('button', { name: 'P1' }));

    await waitFor(() =>
      expect(incidentApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: ['INVESTIGATING'], severity: ['P1'], page: 1 }),
      ),
    );
    expect(screen.getByTestId('location')).toHaveTextContent('status=INVESTIGATING');
    expect(screen.getByRole('button', { name: 'P1' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('debounces search before querying', async () => {
    permissions(['incident:read']);
    renderWithProviders(<IncidentsPage />);
    await screen.findByRole('list', { name: 'Incidents' });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search incidents' }), 'database');
    await waitFor(() =>
      expect(incidentApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'database' })),
    );
    const calls = vi.mocked(incidentApi.list).mock.calls.map(([f]) => f.q);
    expect(calls).not.toContain('d'); // not one request per keystroke
  });

  it('hides "Declare incident" without incident:create (e.g. VIEWER)', async () => {
    permissions(['incident:read']);
    renderWithProviders(<IncidentsPage />);
    await screen.findByRole('list', { name: 'Incidents' });
    expect(screen.queryByRole('button', { name: 'Declare incident' })).not.toBeInTheDocument();
  });

  it('creates an incident with validation', async () => {
    permissions(['incident:read', 'incident:create']);
    vi.mocked(incidentApi.create).mockResolvedValue(incident({ id: 'new', title: 'DB failover' }));
    renderWithProviders(<IncidentsPage />, { route: '/incidents', path: '/incidents' });

    await userEvent.click(await screen.findByRole('button', { name: 'Declare incident' }));
    const dialog = screen.getByRole('dialog', { name: 'Declare an incident' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Declare incident' }));
    expect(
      await within(dialog).findByText('Title must be at least 3 characters'),
    ).toBeInTheDocument();
    expect(incidentApi.create).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText('Title'), 'DB failover');
    await userEvent.selectOptions(within(dialog).getByLabelText('Severity'), 'P1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Service'), 's1');
    await userEvent.type(within(dialog).getByLabelText('Tags'), 'Database, Failover');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Declare incident' }));

    await waitFor(() =>
      expect(incidentApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'DB failover',
          severity: 'P1',
          serviceId: 's1',
          tags: ['database', 'failover'],
        }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/incidents/new'));
  });
});

describe('DashboardPage', () => {
  it('renders KPI tiles from analytics', async () => {
    signIn();
    vi.mocked(governanceApi.dashboard).mockResolvedValue({
      summary: {
        incidentsThisMonth: 12,
        p1ThisMonth: 3,
        openIncidents: 4,
        openP1: 1,
        mttrSeconds: 5400,
        mttaSeconds: 300,
        avgResolutionSecondsAllTime: 7200,
      },
      bySeverity: [{ severity: 'P1', count: 3 }],
      byStatus: [],
      byService: [{ serviceId: 's1', name: 'Payment API', count: 5 }],
      teamWorkload: [{ teamId: 't1', name: 'Backend', open: 2, resolved30d: 7 }],
      trend: [],
      generatedAt: new Date().toISOString(),
    });
    renderWithProviders(<DashboardPage />);
    expect(await screen.findByText('Open incidents')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('1h 30m')).toBeInTheDocument(); // MTTR
    expect(screen.getByText('5m')).toBeInTheDocument(); // MTTA
    expect(screen.getByText('Payment API')).toBeInTheDocument();
    expect(screen.getByText('Backend')).toBeInTheDocument();
  });
});
