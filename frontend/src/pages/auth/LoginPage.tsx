import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../../services/endpoints';
import { Button, ErrorBanner, Field, Input } from '../../components/ui';
import { AuthShell, startSession } from './AuthShell';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});
type FormValues = z.infer<typeof schema>;

/** Only allow same-app relative redirects (prevents open-redirects via ?next=). */
function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}

export function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<unknown>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(schema),
  });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const { accessToken } = await authApi.login(values);
      const me = await startSession(accessToken);
      navigate(me.workspaces.length ? safeNext(params.get('next')) : '/onboarding', {
        replace: true,
      });
    } catch (err) {
      setError(err);
    }
  });

  return (
    <AuthShell
      title="Sign in to your account"
      footer={
        <>
          New to OpsHub?{' '}
          <Link to="/register" className="font-medium text-indigo-600 hover:text-indigo-500">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorBanner error={error} />
        <Field label="Email" error={formState.errors.email?.message}>
          {(id) => (
            <Input
              id={id}
              type="email"
              autoComplete="email"
              invalid={!!formState.errors.email}
              {...register('email')}
            />
          )}
        </Field>
        <Field label="Password" error={formState.errors.password?.message}>
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              invalid={!!formState.errors.password}
              {...register('password')}
            />
          )}
        </Field>
        <div className="flex justify-end">
          <Link to="/forgot-password" className="text-sm text-indigo-600 hover:text-indigo-500">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}
