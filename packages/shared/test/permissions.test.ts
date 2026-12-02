import { describe, expect, it } from 'vitest';
import { ACTIONS, can, papelNoLead, sdrECloser, soCloser, soSdr } from '../src/permissions.js';

const SDR_ALLOWED = [
  'lead:create',
  'lead:update',
  'lead:move',
  'meeting:schedule',
  'meeting:reschedule',
  'meeting:outcome',
  'note:write',
  'task:write',
  'report:view',
  'lead:export',
  'export:whatsapp',
  'chat:use',
];
const CLOSER_ALLOWED = [
  'lead:move',
  'meeting:reschedule',
  'meeting:outcome',
  'sale:register',
  'note:write',
  'task:write',
  'report:view',
  'export:whatsapp',
  'chat:use',
];

describe('can', () => {
  it.each(ACTIONS)('HEAD e %s', (a) =>
    expect(can({ role: 'HEAD' }, a)).toBe(!a.startsWith('mentoria:')),
  );
  it.each(ACTIONS)('SDR e %s', (a) =>
    expect(can({ role: 'SDR' }, a)).toBe(SDR_ALLOWED.includes(a)),
  );
  it.each(ACTIONS)('CLOSER e %s', (a) =>
    expect(can({ role: 'CLOSER' }, a)).toBe(CLOSER_ALLOWED.includes(a)),
  );
});

describe('acompanhamento (mentoria)', () => {
  const MENTORIA = ['mentoria:view', 'mentoria:edit', 'mentoria:export'] as const;

  it('existem as três ações mentoria (controle)', () => {
    expect(ACTIONS.filter((a) => a.startsWith('mentoria:'))).toEqual([...MENTORIA]);
  });
  it('HEAD não tem nenhuma ação mentoria:*', () => {
    for (const a of MENTORIA) expect(can({ role: 'HEAD' }, a)).toBe(false);
  });
  it('DIRETOR e ACOMPANHAMENTO têm as três ações mentoria', () => {
    for (const a of MENTORIA) {
      expect(can({ role: 'DIRETOR' }, a)).toBe(true);
      expect(can({ role: 'ACOMPANHAMENTO' }, a)).toBe(true);
    }
  });
  it('SDR e CLOSER não têm ação mentoria', () => {
    for (const a of MENTORIA) {
      expect(can({ role: 'SDR' }, a)).toBe(false);
      expect(can({ role: 'CLOSER' }, a)).toBe(false);
    }
  });
  it('ACOMPANHAMENTO não tem lead:*, admin:manage nem audit:view', () => {
    for (const a of ACTIONS.filter((x) => !x.startsWith('mentoria:')))
      expect(can({ role: 'ACOMPANHAMENTO' }, a)).toBe(false);
  });
});

// NPAC-90 (Igor 30/11/2026, "1A, 2A"): SDR que também fecha e Closer que também prospecta.
describe('SDR e Closer ao mesmo tempo (NPAC-90)', () => {
  const ambos = [
    { role: 'SDR', canProspect: true, canClose: true },
    { role: 'CLOSER', canProspect: true, canClose: true },
  ] as const;

  it.each(ACTIONS)('quem faz as duas soma as ações: %s', (a) => {
    for (const u of ambos)
      expect(can(u, a)).toBe(SDR_ALLOWED.includes(a) || CLOSER_ALLOWED.includes(a));
  });

  it('sem a caixa da outra função, nada muda', () => {
    expect(can({ role: 'SDR', canProspect: true, canClose: false }, 'sale:register')).toBe(false);
    expect(can({ role: 'CLOSER', canProspect: false, canClose: true }, 'lead:create')).toBe(false);
    // Acompanhamento com caixa (não deveria existir: o banco recusa) não ganha o comercial.
    expect(can({ role: 'ACOMPANHAMENTO', canProspect: true, canClose: true }, 'lead:create')).toBe(
      false,
    );
  });

  it('as restrições do SDR valem só para quem é só SDR; as do closer, só para quem é só closer', () => {
    expect(soSdr({ role: 'SDR', canClose: false })).toBe(true);
    expect(soSdr({ role: 'SDR', canClose: true })).toBe(false);
    expect(soSdr({ role: 'CLOSER', canClose: true })).toBe(false);
    expect(soSdr({ role: 'HEAD', canClose: false })).toBe(false);
    expect(soCloser({ role: 'CLOSER', canProspect: false })).toBe(true);
    expect(soCloser({ role: 'CLOSER', canProspect: true })).toBe(false);
    expect(soCloser({ role: 'SDR', canProspect: true })).toBe(false);
    expect(soCloser({ role: 'DIRETOR', canProspect: false })).toBe(false);
    expect(sdrECloser({ role: 'CLOSER', canProspect: true, canClose: true })).toBe(true);
    expect(sdrECloser({ role: 'SDR', canProspect: true, canClose: false })).toBe(false);
    expect(sdrECloser({ role: 'HEAD', canProspect: true, canClose: true })).toBe(false);
  });

  it('no lead: dono com "Atua como SDR" age como SDR; nos outros, como closer; liderança à parte', () => {
    const lead = { sdrId: 'murilo' };
    const outro = { sdrId: 'ana' };
    const murilo = { id: 'murilo', role: 'CLOSER', canProspect: true } as const;
    expect(papelNoLead(murilo, lead)).toBe('SDR');
    expect(papelNoLead(murilo, outro)).toBe('CLOSER');
    expect(papelNoLead({ id: 'murilo', role: 'SDR', canProspect: true }, lead)).toBe('SDR');
    // Ex-SDR que virou só closer e ainda é dono de leads antigos: continua closer neles.
    expect(papelNoLead({ id: 'murilo', role: 'CLOSER', canProspect: false }, lead)).toBe('CLOSER');
    expect(papelNoLead({ id: 'murilo', role: 'HEAD', canProspect: true }, lead)).toBe('LIDER');
    expect(papelNoLead({ id: 'x', role: 'DIRETOR', canProspect: false }, outro)).toBe('LIDER');
  });
});
