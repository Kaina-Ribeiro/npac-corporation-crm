'use client';

import { useRouter } from 'next/navigation';
import { startNavProgress } from '@/components/shell/nav-progress';

/**
 * Seletor de mês do Painel comercial (NPAC-97). Só ele vai ao navegador: trocar o mês navega para
 * `?mes=AAAA-MM` e o servidor refaz a tela com os números do mês escolhido.
 */
export function PainelMes({
  mes,
  opcoes,
}: {
  mes: string;
  opcoes: { mes: string; rotulo: string }[];
}) {
  const router = useRouter();
  return (
    <label className="pc-mes">
      Mês
      <select
        key={mes}
        className="field"
        defaultValue={mes}
        onChange={(e) => {
          const href = `/relatorios/painel?mes=${e.currentTarget.value}`;
          startNavProgress(href);
          router.push(href);
        }}
      >
        {opcoes.map((o) => (
          <option key={o.mes} value={o.mes}>
            {o.rotulo}
          </option>
        ))}
      </select>
    </label>
  );
}
