import type { Metadata } from 'next';
import { LoginPage } from '@/components/login/pages';

export const metadata: Metadata = { title: 'Login' };

/** Tela de entrada do Acompanhamento (NPAC-52): "ouro líquido de dia"; leva à área do módulo. */
export default async function LoginRoute({
  searchParams,
}: {
  searchParams: Promise<{ volta?: string | string[] }>;
}) {
  return <LoginPage area="ACOMPANHAMENTO" volta={(await searchParams).volta} />;
}
