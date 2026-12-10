import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi, workspaceApi } from '../../services/endpoints';
import { useAuthStore } from '../../stores/auth';
import { Button, ErrorBanner, Field, Input, PageLoader } from '../../components/ui';
import { AuthShell, startSession } from './AuthShell';

const password = z.string().min(10, 'Use at least 10 characters').max(128);

// ─── Register ────────────────────────────────────────────────────────────────

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email: z.string().trim().email('Enter a valid email address'),
  password,
});

export function RegisterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<unknown>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
  });
  const invite = params.get('invite');

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const { accessToken } = await authApi.register(values);
      await startSession(accessToken);
      navigate(invite ? `/accept-invite?token=${encodeURIComponent(invite)}` : '/onboarding', {
        replace: true,
      });
    } catch (err) {
      setError(err);
    }
  });

  return (
    <AuthShell
      title="Create your account"
      subtitle="Start managing incidents with your team."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-indigo-600">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner error={error} />
        <Field label="Full name" error={formState.errors.name?.message}>
          {(id) => <Input id={id} autoComplete="name" {...register('name')} />}
        </Field>
        <Field label="Work email" error={formState.errors.email?.message}>
          {(id) => <Input id={id} type="email" autoComplete="email" {...register('email')} />}
        </Field>
        <Field
          label="Password"
          error={formState.errors.password?.message}
          hint="At least 10 characters."
        >
          {(id) => (
            <Input id={id} type="password" autoComplete="new-password" {...register('password')} />
          )}
        </Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}

// ─── Onboarding: create first workspace ──────────────────────────────────────

export function OnboardingPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const { register, handleSubmit, formState } = useForm<{ name: string }>({
    resolver: zodResolver(
      z.object({ name: z.string().trim().min(2, 'At least 2 characters').max(80) }),
    ),
  });

  const onSubmit = handleSubmit(async ({ name }) => {
    try {
      const ws = await workspaceApi.create(name);
      const me = await authApi.me();
      const store = useAuthStore.getState();
      store.setSession(me.user, me.workspaces);
      store.setActiveWorkspace(ws.id);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err);
    }
  });

  return (
    <AuthShell
      title="Create a workspace"
      subtitle="A workspace holds your company’s teams, services and incidents."
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner error={error} />
        <Field label="Company or workspace name" error={formState.errors.name?.message}>
          {(id) => <Input id={id} placeholder="Acme Corp" {...register('name')} />}
        </Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Create workspace
        </Button>
      </form>
    </AuthShell>
  );
}

// ─── Forgot / reset password ─────────────────────────────────────────────────

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { register, handleSubmit, formState } = useForm<{ email: string }>({
    resolver: zodResolver(
      z.object({ email: z.string().trim().email('Enter a valid email address') }),
    ),
  });
  const onSubmit = handleSubmit(async ({ email }) => {
    await authApi.forgotPassword(email).catch(() => undefined);
    setSent(true);
  });

  return (
    <AuthShell
      title="Reset your password"
      footer={
        <Link to="/login" className="text-indigo-600">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <p className="text-sm text-slate-600">
          If an account exists for that email, we’ve sent a reset link. It expires in 1 hour.
        </p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Field label="Email" error={formState.errors.email?.message}>
            {(id) => <Input id={id} type="email" autoComplete="email" {...register('email')} />}
          </Field>
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const token = params.get('token') ?? '';
  const { register, handleSubmit, formState } = useForm<{ password: string }>({
    resolver: zodResolver(z.object({ password })),
  });
  const onSubmit = handleSubmit(async (values) => {
    try {
      await authApi.resetPassword(token, values.password);
      navigate('/login?reset=1', { replace: true });
    } catch (err) {
      setError(err);
    }
  });

  return (
    <AuthShell title="Choose a new password" subtitle="This signs you out of all other sessions.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner error={error} />
        <Field label="New password" error={formState.errors.password?.message}>
          {(id) => (
            <Input id={id} type="password" autoComplete="new-password" {...register('password')} />
          )}
        </Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting} disabled={!token}>
          Update password
        </Button>
      </form>
    </AuthShell>
  );
}

// ─── Email verification ──────────────────────────────────────────────────────

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [state, setState] = useState<'pending' | 'ok' | 'error'>('pending');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // single-use token: guard against StrictMode double effects
    started.current = true;
    authApi
      .verifyEmail(params.get('token') ?? '')
      .then(() => setState('ok'))
      .catch(() => setState('error'));
  }, [params]);

  return (
    <AuthShell
      title="Email verification"
      footer={
        <Link to="/dashboard" className="text-indigo-600">
          Continue to OpsHub
        </Link>
      }
    >
      {state === 'pending' && <PageLoader />}
      {state === 'ok' && (
        <p className="text-sm text-emerald-700">Your email address has been verified.</p>
      )}
      {state === 'error' && (
        <p className="text-sm text-red-700">This verification link is invalid or has expired.</p>
      )}
    </AuthShell>
  );
}

// ─── Accept invitation ───────────────────────────────────────────────────────

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') ?? '';
  const status = useAuthStore((s) => s.status);
  const [preview, setPreview] = useState<{
    workspaceName: string;
    email: string;
    role: string;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    workspaceApi.previewInvitation(token).then(setPreview).catch(setError);
  }, [token]);

  const accept = async () => {
    setJoining(true);
    try {
      const res = await workspaceApi.acceptInvitation(token);
      const me = await authApi.me();
      const store = useAuthStore.getState();
      store.setSession(me.user, me.workspaces);
      store.setActiveWorkspace(res.workspaceId);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err);
      setJoining(false);
    }
  };

  const next = encodeURIComponent(`/accept-invite?token=${token}`);
  return (
    <AuthShell title="Join workspace">
      <ErrorBanner error={error} />
      {preview && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            You’ve been invited to join <strong>{preview.workspaceName}</strong> as{' '}
            <strong>{preview.role.toLowerCase()}</strong> ({preview.email}).
          </p>
          {status === 'authenticated' ? (
            <Button className="w-full" onClick={accept} loading={joining}>
              Accept invitation
            </Button>
          ) : (
            <div className="flex gap-2">
              <Link to={`/login?next=${next}`} className="flex-1">
                <Button variant="secondary" className="w-full">
                  Sign in
                </Button>
              </Link>
              <Link to={`/register?invite=${encodeURIComponent(token)}`} className="flex-1">
                <Button className="w-full">Create account</Button>
              </Link>
            </div>
          )}
        </div>
      )}
    </AuthShell>
  );
}
