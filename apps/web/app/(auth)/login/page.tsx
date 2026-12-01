import type { Metadata } from 'next';
import { LoginPage } from '@/components/login/pages';

export const metadata: Metadata = { title: 'Login' };

export default async function LoginRoute({
  searchParams,
}: {
  searchParams: Promise<{ volta?: string | string[] }>;
}) {
  return <LoginPage area="COMERCIAL" volta={(await searchParams).volta} />;
}
