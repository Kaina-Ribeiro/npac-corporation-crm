'use client';
import { cloneElement, useId, type ReactElement } from 'react';
import type { StageKey } from '@npac/shared';

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactElement<{ id?: string }>;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-ink2">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}
export function FormError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-danger">
      {message}
    </p>
  ) : null;
}
export const control = 'field w-full text-ink dark:!bg-white/10';
export { button, dangerButton, ghostButton, quietButton } from '@/lib/button';

/**
 * Opções de "mover para". Venda só entra registrando a venda na ficha (a API recusa o
 * movimento direto), então aparece desabilitada para quem ainda não vendeu.
 */
export function StageOptions({
  stages,
  current,
  allowSale = false,
  incomeUnknown = false,
}: {
  stages: { key: StageKey; label: string; unknownIncome?: boolean }[];
  current: StageKey;
  /** Cadastro (NPAC-39): Venda Fechada entra com a reunião e, se quiser, a venda. */
  allowSale?: boolean;
  /** "Descobrindo renda": Criando Relacionamento, Em follow-up, Sem Perfil e a etapa marcada (NPAC-86, 87). */
  incomeUnknown?: boolean;
}) {
  return stages.map((s) => {
    const sale = s.key === 'VENDA' && current !== 'VENDA' && !allowSale;
    // Mesma regra de `stageAllowedForBand` (sh/renda.ts), escrita aqui pelo limite de JS de /leads;
    // a etapa da liderança marcada "Aceita lead sem renda" também libera (NPAC-87).
    const income =
      incomeUnknown && !s.unknownIncome && !['SONDAGEM', 'EM_FOLLOW', 'PERDIDO'].includes(s.key);
    return (
      <option key={s.key} value={s.key} disabled={sale || income}>
        {income
          ? `${s.label} (informe a renda)`
          : sale
            ? `${s.label} (registre na ficha)`
            : s.label}
      </option>
    );
  });
}
