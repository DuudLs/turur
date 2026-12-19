import { useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const MAX_QUOTE_AMOUNT_CENTS = 999_999_999_999n; // $9,999,999,999.99 (fits Decimal(12, 2))

function hasAtMostDecimals(value: number, maxDecimals: number): boolean {
  if (!Number.isFinite(value)) return false;
  const str = String(value);
  if (str.includes('e') || str.includes('E')) return false;
  const [, frac] = str.split('.');
  return !frac || frac.length <= maxDecimals;
}

function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDefaultValidUntil(daysAhead = 30): string {
  const date = new Date();
  date.setDate(date.getDate() + daysAhead);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localDateToEndOfDayIso(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day, 23, 59, 59, 999).toISOString();
}

/**
 * Exact BigInt rounding helpers mirroring the backend's Prisma.Decimal ROUND_HALF_UP
 * semantics so live previews match the persisted quote to the exact cent.
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

function toScaledBigInt(raw: number | undefined, decimals: number): bigint {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 0n;
  }

  const normalized = raw.toString().includes('e') || raw.toString().includes('E')
    ? raw.toFixed(decimals + 4)
    : raw.toString();

  const [intPart, fracPart = ''] = normalized.split('.');
  const extraDigits = Math.max(0, fracPart.length - decimals);
  const paddedFrac = fracPart.padEnd(decimals, '0');
  const scaled = BigInt(`${intPart}${paddedFrac}`);

  if (extraDigits === 0) {
    return scaled;
  }

  return divRoundHalfUp(scaled, 10n ** BigInt(extraDigits));
}

function computeLineCents(item: {
  quantity?: number;
  unitPrice?: number;
  taxRate?: number;
}): {
  lineSubtotalCents: bigint;
  lineTaxCents: bigint;
  lineTotalCents: bigint;
} {
  const qtyScaled = toScaledBigInt(item.quantity, 2);
  const unitPriceCents = toScaledBigInt(item.unitPrice, 2);
  const taxRateScaled = toScaledBigInt(item.taxRate, 2);

  const lineSubtotalCents = divRoundHalfUp(qtyScaled * unitPriceCents, 100n);
  const lineTaxCents = divRoundHalfUp(lineSubtotalCents * taxRateScaled, 10000n);

  return {
    lineSubtotalCents,
    lineTaxCents,
    lineTotalCents: lineSubtotalCents + lineTaxCents,
  };
}

function formatCents(cents: bigint, formatter: Intl.NumberFormat): string {
  const whole = cents / 100n;
  const frac = cents % 100n;
  const numericValue = Number(whole) + Number(frac) / 100;
  return formatter.format(numericValue);
}

const lineItemSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, 'Description is required')
    .max(500, 'Max 500 characters'),
  quantity: z
    .number({ invalid_type_error: 'Enter a valid quantity' })
    .finite('Enter a valid quantity')
    .positive('Must be greater than 0')
    .max(1_000_000, 'Max 1,000,000')
    .refine((v) => hasAtMostDecimals(v, 2), 'Up to 2 decimal places'),
  unitPrice: z
    .number({ invalid_type_error: 'Enter a valid unit price' })
    .finite('Enter a valid unit price')
    .min(0, 'Cannot be negative')
    .max(9_999_999.99, 'Max 9,999,999.99')
    .refine((v) => hasAtMostDecimals(v, 2), 'Up to 2 decimal places'),
  taxRate: z
    .number({ invalid_type_error: 'Enter a valid tax rate' })
    .finite('Enter a valid tax rate')
    .min(0, 'Cannot be negative')
    .max(100, 'Max 100%')
    .refine((v) => hasAtMostDecimals(v, 2), 'Up to 2 decimal places'),
});

const quoteBuilderSchema = z.object({
  clientId: z.string().uuid('Please select a client'),
  validUntil: z
    .string()
    .min(1, 'Expiration date is required')
    .refine((val) => /^\d{4}-\d{2}-\d{2}$/.test(val), 'Choose a valid date')
    .refine((val) => val >= getTodayDateString(), 'Expiration date cannot be in the past'),
  items: z
    .array(lineItemSchema)
    .min(1, 'Add at least one line item')
    .max(100, 'Maximum of 100 line items per quote'),
});

export type QuoteBuilderFormValues = z.infer<typeof quoteBuilderSchema>;

export interface ClientOption {
  id: string;
  name: string;
  companyName?: string | null;
}

export interface CreatedQuoteResponse {
  id: string;
  quoteNumber: string;
  clientId: string;
  ownerId: string;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED';
  publicToken: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  validUntil: string;
  createdAt: string;
  items: Array<{
    id: string;
    description: string;
    quantity: string;
    unitPrice: string;
    taxRate: string;
  }>;
}

interface QuoteBuilderProps {
  clients: ClientOption[];
  apiBaseUrl?: string;
  currency?: string;
  defaultTaxRate?: number;
  onCreated?: (quote: CreatedQuoteResponse) => void;
  onCancel?: () => void;
}

export function QuoteBuilder({
  clients,
  apiBaseUrl = '/api',
  currency = 'USD',
  defaultTaxRate = 20,
  onCreated,
  onCancel,
}: QuoteBuilderProps) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [createdQuote, setCreatedQuote] = useState<CreatedQuoteResponse | null>(null);

  const currencyFormatter = useMemo(
    () =>
      new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [currency],
  );

  const defaultValues = useMemo<QuoteBuilderFormValues>(
    () => ({
      clientId: '',
      validUntil: getDefaultValidUntil(30),
      items: [
        {
          description: '',
          quantity: 1,
          unitPrice: 0,
          taxRate: defaultTaxRate,
        },
      ],
    }),
    [defaultTaxRate],
  );

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<QuoteBuilderFormValues>({
    resolver: zodResolver(quoteBuilderSchema),
    defaultValues,
    mode: 'onBlur',
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'items',
  });

  const watchedItems = useWatch({
    control,
    name: 'items',
  });

  const summary = useMemo(() => {
    let subtotalCents = 0n;
    let taxCents = 0n;

    const lineTotals = (watchedItems ?? []).map((item) => {
      const computed = computeLineCents(item ?? {});
      subtotalCents += computed.lineSubtotalCents;
      taxCents += computed.lineTaxCents;
      return computed;
    });

    const totalCents = subtotalCents + taxCents;
    const exceedsLimit =
      subtotalCents > MAX_QUOTE_AMOUNT_CENTS ||
      taxCents > MAX_QUOTE_AMOUNT_CENTS ||
      totalCents > MAX_QUOTE_AMOUNT_CENTS;

    return {
      lineTotals,
      subtotalCents,
      taxCents,
      totalCents,
      exceedsLimit,
    };
  }, [watchedItems]);

  async function onSubmit(values: QuoteBuilderFormValues) {
    setServerError(null);

    if (summary.exceedsLimit) {
      setServerError('Quote total exceeds the maximum supported amount.');
      return;
    }

    try {
      // Never transmit client-calculated totals; the backend computes and persists them authoritatively.
      const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/quotes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include', // Sends the HttpOnly JWT cookie
        body: JSON.stringify({
          clientId: values.clientId,
          validUntil: localDateToEndOfDayIso(values.validUntil),
          items: values.items.map((item) => ({
            description: item.description.trim(),
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
          })),
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        const message =
          data && typeof data.error === 'string'
            ? data.error
            : `Failed to create quote (HTTP ${response.status})`;
        setServerError(message);
        return;
      }

      const quote = data as CreatedQuoteResponse;
      setCreatedQuote(quote);
      onCreated?.(quote);
    } catch {
      setServerError('Network error while saving the quote. Please try again.');
    }
  }

  function handleCreateAnother() {
    setCreatedQuote(null);
    setServerError(null);
    reset({
      clientId: '',
      validUntil: getDefaultValidUntil(30),
      items: [
        {
          description: '',
          quantity: 1,
          unitPrice: 0,
          taxRate: defaultTaxRate,
        },
      ],
    });
  }

  if (createdQuote) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              {createdQuote.status}
            </span>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
              Quote {createdQuote.quoteNumber} created
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Totals were verified and saved by the server.
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Total
            </p>
            <p className="text-2xl font-bold tabular-nums text-slate-900">
              {currencyFormatter.format(Number(createdQuote.total))}
            </p>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">Subtotal</dt>
            <dd className="mt-1 font-medium tabular-nums text-slate-900">
              {currencyFormatter.format(Number(createdQuote.subtotal))}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Tax</dt>
            <dd className="mt-1 font-medium tabular-nums text-slate-900">
              {currencyFormatter.format(Number(createdQuote.taxAmount))}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Valid until</dt>
            <dd className="mt-1 font-medium text-slate-900">
              {new Date(createdQuote.validUntil).toLocaleDateString()}
            </dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={handleCreateAnother}
            className="inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            Create another quote
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Back to quotes
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="mx-auto max-w-6xl space-y-6"
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            New Quote
          </h1>
          <p className="text-sm text-slate-600">
            Add line items below to prepare a draft quote for your client.
          </p>
        </div>
      </div>

      {serverError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {serverError}
        </div>
      )}

      {summary.exceedsLimit && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          Quote total exceeds the maximum supported amount.
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left / Main Form Column */}
        <div className="space-y-6 lg:col-span-2">
          {/* Quote Details Card */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Quote Details
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="quote-client"
                  className="block text-sm font-medium text-slate-700"
                >
                  Client
                </label>
                <select
                  id="quote-client"
                  {...register('clientId')}
                  className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50"
                  disabled={clients.length === 0}
                  aria-invalid={Boolean(errors.clientId)}
                >
                  <option value="">
                    {clients.length === 0 ? 'No clients available' : 'Select a client...'}
                  </option>
                  {clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.companyName
                        ? `${client.name} — ${client.companyName}`
                        : client.name}
                    </option>
                  ))}
                </select>
                {errors.clientId && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {errors.clientId.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="quote-valid-until"
                  className="block text-sm font-medium text-slate-700"
                >
                  Valid Until
                </label>
                <input
                  id="quote-valid-until"
                  type="date"
                  min={getTodayDateString()}
                  {...register('validUntil')}
                  className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  aria-invalid={Boolean(errors.validUntil)}
                />
                {errors.validUntil && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">
                    {errors.validUntil.message}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Line Items Card */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Line Items
              </h2>
              <span className="text-xs font-medium text-slate-500">
                {fields.length} {fields.length === 1 ? 'item' : 'items'}
              </span>
            </div>

            {(errors.items?.root?.message ?? errors.items?.message) && (
              <p className="mt-2 text-xs font-medium text-rose-600">
                {errors.items?.root?.message ?? errors.items?.message}
              </p>
            )}

            {/* Desktop Column Headers */}
            <div className="mt-4 hidden grid-cols-12 gap-3 border-b border-slate-200 pb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
              <div className="col-span-5">Description</div>
              <div className="col-span-2 text-right">Qty</div>
              <div className="col-span-2 text-right">Unit Price</div>
              <div className="col-span-1 text-right">Tax %</div>
              <div className="col-span-2 text-right">Line Total</div>
            </div>

            <div className="mt-3 space-y-4 md:mt-0 md:divide-y md:divide-slate-100 md:space-y-0">
              {fields.map((field, index) => {
                const itemError = errors.items?.[index];
                const lineMetrics = summary.lineTotals[index] ?? {
                  lineSubtotalCents: 0n,
                  lineTaxCents: 0n,
                  lineTotalCents: 0n,
                };

                return (
                  <div
                    key={field.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 md:grid md:grid-cols-12 md:items-start md:gap-3 md:rounded-none md:border-0 md:bg-transparent md:px-0 md:py-4"
                  >
                    {/* Description */}
                    <div className="md:col-span-5">
                      <label
                        htmlFor={`item-desc-${field.id}`}
                        className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
                      >
                        Description
                      </label>
                      <input
                        id={`item-desc-${field.id}`}
                        type="text"
                        placeholder="e.g. Website redesign & discovery"
                        {...register(`items.${index}.description`)}
                        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        aria-invalid={Boolean(itemError?.description)}
                      />
                      {itemError?.description && (
                        <p className="mt-1 text-xs font-medium text-rose-600">
                          {itemError.description.message}
                        </p>
                      )}
                    </div>

                    {/* Quantity, Unit Price, Tax % grid on mobile */}
                    <div className="mt-3 grid grid-cols-3 gap-3 md:contents">
                      <div className="md:col-span-2">
                        <label
                          htmlFor={`item-qty-${field.id}`}
                          className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
                        >
                          Qty
                        </label>
                        <input
                          id={`item-qty-${field.id}`}
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0.01"
                          {...register(`items.${index}.quantity`, {
                            valueAsNumber: true,
                          })}
                          className="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-right text-sm tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                          aria-invalid={Boolean(itemError?.quantity)}
                        />
                        {itemError?.quantity && (
                          <p className="mt-1 text-xs font-medium text-rose-600 md:text-right">
                            {itemError.quantity.message}
                          </p>
                        )}
                      </div>

                      <div className="md:col-span-2">
                        <label
                          htmlFor={`item-price-${field.id}`}
                          className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
                        >
                          Unit Price
                        </label>
                        <input
                          id={`item-price-${field.id}`}
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          {...register(`items.${index}.unitPrice`, {
                            valueAsNumber: true,
                          })}
                          className="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-right text-sm tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                          aria-invalid={Boolean(itemError?.unitPrice)}
                        />
                        {itemError?.unitPrice && (
                          <p className="mt-1 text-xs font-medium text-rose-600 md:text-right">
                            {itemError.unitPrice.message}
                          </p>
                        )}
                      </div>

                      <div className="md:col-span-1">
                        <label
                          htmlFor={`item-tax-${field.id}`}
                          className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
                        >
                          Tax %
                        </label>
                        <input
                          id={`item-tax-${field.id}`}
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          max="100"
                          {...register(`items.${index}.taxRate`, {
                            valueAsNumber: true,
                          })}
                          className="block w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-right text-sm tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                          aria-invalid={Boolean(itemError?.taxRate)}
                        />
                        {itemError?.taxRate && (
                          <p className="mt-1 text-xs font-medium text-rose-600 md:text-right">
                            {itemError.taxRate.message}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Line Total + Remove */}
                    <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-3 md:col-span-2 md:mt-0 md:flex-col md:items-end md:justify-start md:border-0 md:pt-2">
                      <span className="text-xs font-medium text-slate-500 md:hidden">
                        Line Total (incl. tax)
                      </span>
                      <div className="flex items-center gap-2 md:flex-col md:items-end md:gap-1">
                        <span className="text-sm font-semibold tabular-nums text-slate-900">
                          {formatCents(lineMetrics.lineTotalCents, currencyFormatter)}
                        </span>
                        <button
                          type="button"
                          onClick={() => remove(index)}
                          disabled={fields.length === 1}
                          aria-label={`Remove line item ${index + 1}`}
                          className="rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() =>
                  append({
                    description: '',
                    quantity: 1,
                    unitPrice: 0,
                    taxRate: defaultTaxRate,
                  })
                }
                disabled={fields.length >= 100}
                className="inline-flex items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-indigo-600 transition hover:border-indigo-400 hover:bg-indigo-50/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span aria-hidden="true" className="text-base leading-none">
                  +
                </span>
                Add line item
              </button>
            </div>
          </section>
        </div>

        {/* Right / Sticky Summary Column */}
        <aside className="lg:col-span-1">
          <div className="sticky top-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Quote Summary
            </h2>

            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Subtotal</dt>
                <dd className="font-medium tabular-nums text-slate-900">
                  {formatCents(summary.subtotalCents, currencyFormatter)}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Tax</dt>
                <dd className="font-medium tabular-nums text-slate-900">
                  {formatCents(summary.taxCents, currencyFormatter)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-3">
                <dt className="text-base font-semibold text-slate-900">Total</dt>
                <dd className="text-xl font-bold tabular-nums text-slate-900">
                  {formatCents(summary.totalCents, currencyFormatter)}
                </dd>
              </div>
            </dl>

            <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
              Tax is rounded per line item. Final totals are recalculated and verified
              by the server when you save this draft quote.
            </p>

            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="submit"
                disabled={isSubmitting || clients.length === 0 || summary.exceedsLimit}
                aria-busy={isSubmitting}
                className="inline-flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? 'Saving quote...' : 'Save draft quote'}
              </button>

              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  disabled={isSubmitting}
                  className="inline-flex w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </form>
  );
}

export default QuoteBuilder;
