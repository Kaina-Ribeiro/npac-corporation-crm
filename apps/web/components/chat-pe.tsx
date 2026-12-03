import { hora } from '@/lib/chat-format';
import type { Mensagem } from '@/lib/chat-mensagem';
import { icAlerta } from './chat-icons';

/** Embaixo do bloco: a hora, quanto falta para o arquivo subir ou, se não foi, o que dá para fazer. */
export function PeDoBloco({
  mensagens,
  onTentar,
  onDescartar,
}: {
  mensagens: Mensagem[];
  onTentar: (id: number) => void;
  onDescartar: (id: number) => void;
}) {
  const fim = mensagens.at(-1)!;
  if (fim.falhou)
    return (
      <div className="ch-envio">
        <p role="alert">
          <b>
            {icAlerta}
            Não enviada
          </b>
          {fim.motivo}
        </p>
        <button type="button" className="toque" onClick={() => onTentar(fim.id)}>
          Tentar de novo
        </button>
        <button type="button" className="quieto toque" onClick={() => onDescartar(fim.id)}>
          Descartar
        </button>
      </div>
    );
  // Vários de uma vez: conta o que está subindo agora.
  const subindo = mensagens.find((m) => m.indo && m.pct !== undefined);
  if (subindo) return <p className="ch-envio">Enviando {Math.floor(subindo.pct! * 100)}%</p>;
  return <span className="ch-hora">{hora(fim.createdAt)}</span>;
}
