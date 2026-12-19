import { useEffect, useState } from 'react';

interface PublicQuoteData {
  quoteNumber: string;
  status: 'SENT' | 'ACCEPTED' | 'REJECTED';
  subtotal: string;
  taxAmount: string;
  total: string;
  validUntil: string;
  respondedAt: string | null;
  createdAt: string;
  isExpired: boolean;
  client: {
    name: string;
    companyName: string | null;
  };
  items: Array<{
    id: string;
    description: string;
    quantity: string;
    unitPrice: string;
    taxRate: string;
  }>;
}

const eurFormatter = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const STATUS_BADGE: Record<PublicQuoteData['status'], string> = {
  SENT: 'bg-amber-50 text-amber-800 border-amber-200',
  ACCEPTED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

export function PublicQuoteView({ publicToken }: { publicToken: string }) {
  const [quote, setQuote] = useState<PublicQuoteData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/quotes/public/${encodeURIComponent(publicToken)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(data?.error || `Failed to load quote (HTTP ${res.status})`);
        }
        return data as PublicQuoteData;
      })
      .then((data) => {
        if (!cancelled) setQuote(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load quote');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [publicToken]);

  async function respond(decision: 'ACCEPTED' | 'REJECTED') {
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/quotes/public/${encodeURIComponent(publicToken)}/respond`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || `Failed to submit response (HTTP ${res.status})`);
        return;
      }
      setQuote(data as PublicQuoteData);
    } catch {
      setError('Network error while sending your response.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
            Client Quote View
          </p>
          <a
            href="/"
            className="text-xs font-medium text-slate-500 transition hover:text-slate-900"
          >
            Back to CRM
          </a>
        </div>

        {loading && (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
            Loading quote...
          </div>
        )}

        {error && !loading && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
            {error}
          </div>
        )}

        {quote && !loading && (
          <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <header className="flex flex-col gap-4 border-b border-slate-200 p-6 sm:flex-row sm:items-start sm:justify-between sm:p-8">
              <div>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${STATUS_BADGE[quote.status]}`}
                >
                  {quote.status}
                </span>
                <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
                  Quote {quote.quoteNumber}
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Prepared for{' '}
                  <span className="font-medium text-slate-900">
                    {quote.client.name}
                  </span>
                  {quote.client.companyName ? ` (${quote.client.companyName})` : ''}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Total Due
                </p>
                <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">
                  {eurFormatter.format(Number(quote.total))}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Valid until {new Date(quote.validUntil).toLocaleDateString()}
                  {quote.isExpired && quote.status === 'SENT' ? ' (Expired)' : ''}
                </p>
              </div>
            </header>

            <div className="overflow-x-auto p-6 sm:p-8">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="pb-3">Description</th>
                    <th className="pb-3 text-right">Qty</th>
                    <th className="pb-3 text-right">Unit Price</th>
                    <th className="pb-3 text-right">Tax %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {quote.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {item.description}
                      </td>
                      <td className="py-3 text-right tabular-nums text-slate-700">
                        {item.quantity}
                      </td>
                      <td className="py-3 text-right tabular-nums text-slate-700">
                        {eurFormatter.format(Number(item.unitPrice))}
                      </td>
                      <td className="py-3 text-right tabular-nums text-slate-700">
                        {item.taxRate}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <dl className="ml-auto mt-6 max-w-xs space-y-2 border-t border-slate-200 pt-4 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-600">Subtotal</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {eurFormatter.format(Number(quote.subtotal))}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-600">Tax</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {eurFormatter.format(Number(quote.taxAmount))}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold">
                  <dt className="text-slate-900">Total</dt>
                  <dd className="tabular-nums text-slate-900">
                    {eurFormatter.format(Number(quote.total))}
                  </dd>
                </div>
              </dl>
            </div>

            <footer className="border-t border-slate-200 bg-slate-50 px-6 py-5 sm:px-8">
              {quote.status === 'SENT' ? (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-slate-600">
                    Please review the line items and accept or reject this quote.
                  </p>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void respond('REJECTED')}
                      className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={submitting || quote.isExpired}
                      onClick={() => void respond('ACCEPTED')}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Accept Quote
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-700">
                  This quote was marked as{' '}
                  <span className="font-semibold">{quote.status}</span>
                  {quote.respondedAt
                    ? ` on ${new Date(quote.respondedAt).toLocaleString()}.`
                    : '.'}
                </p>
              )}
            </footer>
          </article>
        )}
      </div>
    </div>
  );
}
