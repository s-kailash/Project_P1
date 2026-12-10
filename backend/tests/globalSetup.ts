import { execSync } from 'node:child_process';
import { loadEnv } from 'vite';

/** Applies migrations to the dedicated test database once per test run. */
export default function setup() {
  const env = loadEnv('test', process.cwd(), '');
  if (!env.DATABASE_URL?.includes('_test')) {
    throw new Error('Refusing to run tests: DATABASE_URL does not point at a *_test database');
  }
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, ...env } });
}
