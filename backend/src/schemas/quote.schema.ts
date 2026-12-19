import { z } from 'zod';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function hasAtMostDecimals(value: number, maxDecimals: number): boolean {
  if (!Number.isFinite(value)) return false;
  const str = String(value);
  if (str.includes('e') || str.includes('E')) return false;
  const [, frac] = str.split('.');
  return !frac || frac.length <= maxDecimals;
}

function parseValidUntil(input: string): Date | null {
  if (DATE_ONLY_REGEX.test(input)) {
    const [yearStr, monthStr, dayStr] = input.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);

    // Build end-of-day UTC so picking "today" stays valid across client timezones
    const date = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date;
  }

  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export const quoteItemInputSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(1, 'Description is required')
      .max(500, 'Description must be 500 characters or fewer'),
    quantity: z
      .number({ invalid_type_error: 'Quantity must be a number' })
      .finite('Quantity must be a finite number')
      .positive('Quantity must be greater than 0')
      .max(1_000_000, 'Quantity exceeds maximum allowed value')
      .refine((v) => hasAtMostDecimals(v, 2), {
        message: 'Quantity can have at most 2 decimal places',
      }),
    unitPrice: z
      .number({ invalid_type_error: 'Unit price must be a number' })
      .finite('Unit price must be a finite number')
      .min(0, 'Unit price cannot be negative')
      .max(9_999_999.99, 'Unit price exceeds maximum allowed value')
      .refine((v) => hasAtMostDecimals(v, 2), {
        message: 'Unit price can have at most 2 decimal places',
      }),
    taxRate: z
      .number({ invalid_type_error: 'Tax rate must be a number' })
      .finite('Tax rate must be a finite number')
      .min(0, 'Tax rate cannot be negative')
      .max(100, 'Tax rate cannot exceed 100%')
      .refine((v) => hasAtMostDecimals(v, 2), {
        message: 'Tax rate can have at most 2 decimal places',
      }),
  })
  .strict();

export const createQuoteSchema = z
  .object({
    clientId: z.string().uuid('A valid client ID is required'),
    validUntil: z
      .string()
      .trim()
      .min(1, 'Expiration date is required')
      .refine((val) => parseValidUntil(val) !== null, {
        message: 'Invalid expiration date format (expected YYYY-MM-DD or ISO-8601)',
      })
      .transform((val) => parseValidUntil(val) as Date)
      .refine((date) => date.getTime() >= Date.now(), {
        message: 'Expiration date cannot be in the past',
      }),
    items: z
      .array(quoteItemInputSchema)
      .min(1, 'At least one line item is required')
      .max(100, 'A quote cannot contain more than 100 line items'),
  })
  .strict();

export const publicTokenParamSchema = z.object({
  publicToken: z.string().uuid('Invalid quote token'),
});

export const respondQuoteSchema = z
  .object({
    decision: z.enum(['ACCEPTED', 'REJECTED'], {
      errorMap: () => ({ message: 'Decision must be either ACCEPTED or REJECTED' }),
    }),
  })
  .strict();

export type QuoteItemInput = z.infer<typeof quoteItemInputSchema>;
export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;
export type RespondQuoteInput = z.infer<typeof respondQuoteSchema>;
