import { Prisma } from '@prisma/client';
import type { QuoteItemInput } from '../schemas/quote.schema';

const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');
const HUNDRED = new Prisma.Decimal(100);

export class PricingOverflowError extends Error {
  constructor(message = 'Calculated quote totals exceed the maximum supported amount') {
    super(message);
    this.name = 'PricingOverflowError';
  }
}

export interface CalculatedQuoteItem {
  position: number;
  description: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  taxRate: Prisma.Decimal;
}

export interface CalculatedQuoteTotals {
  items: CalculatedQuoteItem[];
  subtotal: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  total: Prisma.Decimal;
}

/**
 * Computes quote totals strictly on the server using fixed-precision Decimal math.
 * Rounding happens per line item (ROUND_HALF_UP to 2 decimals) so printed line
 * amounts always reconcile exactly with the stored subtotal, taxAmount, and total.
 */
export function calculateQuoteTotals(rawItems: QuoteItemInput[]): CalculatedQuoteTotals {
  let subtotal = new Prisma.Decimal(0);
  let taxAmount = new Prisma.Decimal(0);

  const items: CalculatedQuoteItem[] = rawItems.map((item, index) => {
    const quantity = new Prisma.Decimal(item.quantity).toDecimalPlaces(
      2,
      Prisma.Decimal.ROUND_HALF_UP,
    );
    const unitPrice = new Prisma.Decimal(item.unitPrice).toDecimalPlaces(
      2,
      Prisma.Decimal.ROUND_HALF_UP,
    );
    const taxRate = new Prisma.Decimal(item.taxRate).toDecimalPlaces(
      2,
      Prisma.Decimal.ROUND_HALF_UP,
    );

    const lineSubtotal = quantity
      .mul(unitPrice)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const lineTax = lineSubtotal
      .mul(taxRate)
      .div(HUNDRED)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    subtotal = subtotal.plus(lineSubtotal);
    taxAmount = taxAmount.plus(lineTax);

    return {
      position: index,
      description: item.description,
      quantity,
      unitPrice,
      taxRate,
    };
  });

  const total = subtotal.plus(taxAmount);

  if (
    subtotal.gt(MAX_DECIMAL_12_2) ||
    taxAmount.gt(MAX_DECIMAL_12_2) ||
    total.gt(MAX_DECIMAL_12_2)
  ) {
    throw new PricingOverflowError();
  }

  return {
    items,
    subtotal,
    taxAmount,
    total,
  };
}
