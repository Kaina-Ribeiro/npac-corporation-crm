import { expect, test, type Page } from '@playwright/test';
import { closeTestConnections, ownerSql } from '@npac/db/testing';
import { E2E_DB, E2E_PASSWORD } from './env.js';

// NPAC-89 (Igor, 30/11/2026, "16A"): a liderança só vê "1 h"/"15 min: não confirmada" do lembrete que a
// reunião já tinha quando foi marcada. Reunião marcada depois desse horário não acusa o SDR.
const owner = ownerSql(E2E_DB);

test.beforeEach(async () => {
  await owner`truncate rate_limit`;
});
test.afterAll(async () => closeTestConnections());

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Usuário', { exact: true }).fill(email.split('@')[0]!);
  await page.getByLabel('Senha').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await page.waitForURL(/\/dashboard/);
}

const unico = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

async function novoLead(page: Page, nome: string) {
  const [ale] = await owner<{ id: string }[]>`select id from "user" where username = 'ale'`;
  const res = await page.request.post('/api/leads', {
    data: {
      name: nome,
      instagram: `@selo.${unico()}`,
      incomeBand: 'R5_8K',
      source: 'BIO',
      sdrId: ale!.id,
    },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

test('selo "não confirmada" só do lembrete que já existia quando a reunião foi marcada', async ({
  page,
}) => {
  await login(page, 'ronaldo@npac.com.br');
  const [sonia] = await owner<{ id: string }[]>`select id from "user" where username = 'sonia'`;
  const confirmacoes = page.getByLabel('Confirmações ao lead');

  // Marcada há 2 dias para daqui a 10 min: os dois lembretes passaram sem confirmação.
  const antiga = await novoLead(page, `Lead reunião antiga ${unico()}`);
  await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, created_at)
    values (${antiga}, ${sonia!.id}, now() + interval '10 minutes', 'DIRETO',
      (select id from "user" where username = 'ale'), now() - interval '2 days')`;
  await page.goto(`/leads/${antiga}`);
  await expect(confirmacoes).toContainText('1 h: não confirmada');
  await expect(confirmacoes).toContainText('15 min: não confirmada');

  // Marcada agora para daqui a 10 min: o horário dos dois lembretes já tinha passado.
  const nova = await novoLead(page, `Lead reunião nova ${unico()}`);
  const marcada = await page.request.post('/api/meetings', {
    data: {
      leadId: nova,
      closerId: sonia!.id,
      scheduledAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      origin: 'DIRETO',
    },
  });
  expect(marcada.ok()).toBe(true);
  await page.goto(`/leads/${nova}`);
  await expect(page.getByText('Agendada').first()).toBeVisible();
  await expect(confirmacoes).toHaveCount(0);
  await page.screenshot({ path: 'test-results/npac-89-sem-selo.png', fullPage: true });
});
