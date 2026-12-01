import { NextResponse, type NextRequest } from 'next/server';
import { VOLTA_PARAM, voltaSegura } from '@npac/shared/volta';
import { loginPath } from './lib/login-path';

const SESSION_COOKIES = ['better-auth.session_token', '__Secure-better-auth.session_token'];
const PUBLIC_PATHS = [
  '/login',
  '/login/solicitar',
  '/login/esqueci',
  '/login/nova-senha',
  '/login/acompanhamento',
  '/login/acompanhamento/solicitar',
  '/login/acompanhamento/esqueci',
];

function csp(nonce: string): string {
  const dev = process.env.NODE_ENV === 'development';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    // Player da gravação da reunião (NPAC-78): só a prévia do Google Drive.
    'frame-src https://drive.google.com',
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasSession = SESSION_COOKIES.some((c) => request.cookies.has(c));

  // Checagem otimista: a validação real da sessão acontece no layout via /api/me.
  if (!hasSession && !PUBLIC_PATHS.includes(pathname)) {
    const url = request.nextUrl.clone();
    // Sem sessão no módulo, a tela de entrada do Acompanhamento; no resto, a do CRM.
    url.pathname = loginPath(pathname);
    url.search = '';
    // O login volta para a tela pedida (NPAC-92: "Abrir no CRM" do Telegram, sem a sessão).
    const volta = voltaSegura(pathname + request.nextUrl.search);
    if (volta) url.searchParams.set(VOLTA_PARAM, volta);
    return NextResponse.redirect(url);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const policy = csp(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  // O layout usa o caminho para barrar telas fora do acesso do cargo (só o caminho, sem query).
  requestHeaders.set('x-pathname', pathname);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = {
  matcher: [
    {
      source:
        '/((?!api|_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|.*\\.(?:svg|png|ico|woff2?)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
