import type { IncomeBand } from './enums.js';

/**
 * Lead em "Descobrindo renda" nasce em Criando Relacionamento, a etapa de descobrir os dados, e só
 * vai para a reunião quando a renda é descoberta (Igor, 10/11/2026). Sem a renda, também vai para
 * Em follow-up e Sem Perfil, para marcar um novo follow quando não responde (NPAC-86, Gabriel
 * 30/11/2026). Gatilho na 0095 (antes, 0041). Fora de `enums.ts`, que entra
 * inteiro no JS de `/leads` (`@npac/shared/renda`).
 */
export const INCOME_DISCOVERY_STAGE = 'SONDAGEM';
export const INCOME_UNKNOWN_STAGES: readonly string[] = [
  INCOME_DISCOVERY_STAGE,
  'EM_FOLLOW',
  'PERDIDO',
];
/**
 * A etapa aceita o lead nessa faixa. Etapa da liderança marcada "Aceita lead sem renda" também aceita
 * (NPAC-87, Igor "12A"): passe a etapa do catálogo (`{ key, unknownIncome }`) quando tiver.
 */
export const stageAllowedForBand = (
  band: IncomeBand,
  stage: string | { key: string; unknownIncome?: boolean },
) =>
  band !== 'DESCOBRINDO' ||
  (typeof stage === 'string'
    ? INCOME_UNKNOWN_STAGES.includes(stage)
    : INCOME_UNKNOWN_STAGES.includes(stage.key) || stage.unknownIncome === true);
