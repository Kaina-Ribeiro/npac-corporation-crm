'use client';
import type { ProductDTO } from '@npac/shared';
import { useState, type FormEvent } from 'react';
import { clientApi } from '@/lib/client-api';
import { SALE_METHODS } from '@/lib/sold-fields';
import { button, control, Field, FormError, quietButton } from './crm-ui';
import { showToast } from './toast';

/**
 * Marcar venda (NPAC-48, Igor 17/11/2026): depois da reunião realizada, o SDR escolhe só o produto
 * vendido, sem valor. O lead vai para Venda como "venda a registrar" e o closer da reunião recebe
 * o aviso para pôr o valor. Os produtos são os do closer da venda: o da reunião ou, vindo de Agendou
 * Pagamento (NPAC-68), o do pagamento, já com o produto do pagamento escolhido.
 * Forma de pagamento (NPAC-96, Igor 01/12/2026, "1C"): obrigatória, sem valor escolhido de início; no
 * boleto, a venda conta para o SDR sem a renda extra. Quando o closer registrar, vale a forma dele.
 */
export function SaleMark({
  leadId,
  version,
  closerName,
  products,
  defaultProductId = '',
  inline = false,
  onDone,
}: {
  leadId: string;
  version: number;
  closerName: string;
  products: ProductDTO[];
  defaultProductId?: string;
  /** Na linha do "Mover para" (NPAC-68): botão alinhado ao select; aberto, ocupa a largura toda. */
  inline?: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [method, setMethod] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const productId = String(new FormData(e.currentTarget).get('productId') ?? '');
    if (!productId || !method) {
      setError(productId ? 'Escolha a forma de pagamento.' : 'Escolha o produto vendido.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await clientApi(`/api/leads/${leadId}/sale-mark`, 'POST', { version, productId, method });
      showToast();
      setOpen(false);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <button
        type="button"
        className={inline ? button : `${button} self-start`}
        onClick={() => setOpen(true)}
      >
        Marcar venda
      </button>
    );
  return (
    <form
      onSubmit={submit}
      className={`flex flex-col gap-3 rounded-2xl border border-line p-4 ${inline ? 'w-full' : ''}`}
      aria-label="Marcar venda"
    >
      <Field label="Produto vendido">
        <select
          name="productId"
          className={control}
          defaultValue={products.some((p) => p.id === defaultProductId) ? defaultProductId : ''}
          required
          autoFocus
        >
          <option value="" disabled>
            Escolha o produto
          </option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Forma de pagamento">
        <select
          name="method"
          className={control}
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          required
        >
          <option value="" disabled>
            Escolha a forma de pagamento
          </option>
          {SALE_METHODS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <p className="text-xs text-ink2">
        {method === 'BANK_SLIP' && 'No boleto, a venda conta, mas sem a renda extra do SDR. '}O lead
        vai para Venda e {closerName} recebe o aviso para registrar o valor.
      </p>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy || !products.length}>
          {busy ? 'Salvando…' : 'Marcar venda'}
        </button>
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            setOpen(false);
            setError('');
          }}
        >
          Cancelar
        </button>
      </div>
      {!products.length && (
        <p className="text-xs text-ink2">
          {closerName} não tem produto ativo no catálogo. Peça à liderança.
        </p>
      )}
    </form>
  );
}
