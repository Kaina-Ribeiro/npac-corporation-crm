import 'server-only';
import type { AccessArea } from '@npac/shared/enums';
import { voltaSegura } from '@npac/shared/volta';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { LAST_USER_COOKIE } from '@/lib/last-user';
import { getSession } from '@/lib/session';
import { LOGIN_AREA, validLastUser } from './area';
import { AuthShell } from './auth-shell';
import { ForgotPasswordForm } from './forgot-password-form';
import { LoginForm } from './login-form';
import { RequestAccessForm } from './request-access-form';

/**
 * As telas de entrada de cada área (NPAC-52): `/login…` (CRM) e `/login/acompanhamento…` usam as
 * mesmas páginas; muda só a aparência, os textos e para onde o login leva.
 */
async function lastUser() {
  // Gravado pelo próprio formulário após um login bem-sucedido neste aparelho (Path=/login).
  return validLastUser((await cookies()).get(LAST_USER_COOKIE)?.value);
}

/** Quem já está logado segue para a área da tela (ou para a tela pedida, `destino`). */
async function semSessao(area: AccessArea, destino = LOGIN_AREA[area].destino) {
  if (await getSession()) redirect(destino);
}

/**
 * `volta` (NPAC-92): a tela que a pessoa abriu sem sessão (o `proxy.ts` põe na URL). Inválida ou
 * de outro site, o login segue para a área da tela, como antes.
 */
export async function LoginPage({ area, volta }: { area: AccessArea; volta?: string | string[] }) {
  const destino =
    (typeof volta === 'string' ? voltaSegura(volta) : null) ?? LOGIN_AREA[area].destino;
  await semSessao(area, destino);
  return (
    <AuthShell area={area} outraTela>
      <LoginForm lastUser={await lastUser()} area={area} destino={destino} />
    </AuthShell>
  );
}

export async function RequestAccessPage({ area }: { area: AccessArea }) {
  await semSessao(area);
  return (
    <AuthShell area={area}>
      <RequestAccessForm area={area} />
    </AuthShell>
  );
}

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** A API diz se há envio de e-mail; sem ele (ou sem resposta), segue o caminho da liderança. */
async function mailEnabled(): Promise<boolean> {
  const res = await fetch(`${API}/api/auth/forgot-password/status`, { cache: 'no-store' }).catch(
    () => null,
  );
  const body = (await res?.json().catch(() => null)) as { enabled?: boolean } | null;
  return body?.enabled === true;
}

export async function ForgotPasswordPage({ area }: { area: AccessArea }) {
  await semSessao(area);
  return (
    <AuthShell area={area}>
      <ForgotPasswordForm enabled={await mailEnabled()} lastUser={await lastUser()} area={area} />
    </AuthShell>
  );
}
