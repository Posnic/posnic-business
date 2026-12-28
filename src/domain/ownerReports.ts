import type { BusinessInsights } from "./businessInsights";

// Only regroup validated hourly buckets. No inference of covers, occupancy or kitchen times.
export function serviceWindows(hours: BusinessInsights["hours"]) {
  return [
    { name: "Overnight", start: 0, end: 6 },
    { name: "Breakfast", start: 6, end: 11 },
    { name: "Lunch", start: 11, end: 15 },
    { name: "Afternoon", start: 15, end: 18 },
    { name: "Dinner", start: 18, end: 24 },
  ].map(({ name, start, end }) => {
    const rows = hours.filter((h) => h.hour >= start && h.hour < end);
    return {
      name,
      start,
      end,
      bills: rows.reduce((x, h) => x + h.bills, 0),
      billed: rows.reduce((x, h) => x + h.billedSalesMinor, 0),
    };
  });
}

export function readAmount(text: string, digits: number) {
  if (!/^\d{1,10}([.,]\d+)?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(/[.,]/);
  if (fraction.length > digits) return null;
  const minor = Number(whole + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(minor) &&
    minor <= Math.floor(Number.MAX_SAFE_INTEGER / 100)
    ? minor
    : null;
}
export function offerEstimate(
  price: string,
  cost: string,
  percent: string,
  digits: number,
) {
  const sell = readAmount(price, digits),
    expense = readAmount(cost, digits);
  if (!sell || expense === null || !/^([1-9]|[1-9]\d|100)$/.test(percent))
    return null;
  const discounted = sell - Math.round((sell * Number(percent)) / 100);
  const profit = discounted - expense;
  return {
    discounted,
    profit,
    units: profit > 0 ? Math.ceil((10 * (sell - expense)) / profit) : null,
  };
}

// A scenario uses the owner's quantities, never a forecast or a price update.
export function compareOffer(
  price: string,
  cost: string,
  percent: string,
  digits: number,
  usual: string,
  expected: string,
) {
  const offer = offerEstimate(price, cost, percent, digits);
  const sell = readAmount(price, digits),
    expense = readAmount(cost, digits);
  if (
    !offer ||
    !sell ||
    expense === null ||
    !/^[1-9]\d{0,5}$/.test(usual) ||
    !/^(0|[1-9]\d{0,5})$/.test(expected)
  )
    return null;
  const normal = BigInt(sell - expense) * BigInt(usual);
  const projected = BigInt(offer.profit) * BigInt(expected);
  const revenue = BigInt(offer.discounted) * BigInt(expected);
  const change = projected - normal;
  const match =
    offer.profit > 0
      ? (normal + BigInt(offer.profit) - 1n) / BigInt(offer.profit)
      : null;
  if (
    [normal, projected, change, revenue, match ?? 0n].some(
      (n) => !Number.isSafeInteger(Number(n)),
    )
  )
    return null;
  return {
    normal: Number(normal),
    projected: Number(projected),
    change: Number(change),
    revenue: Number(revenue),
    match: match === null ? null : Number(match),
  };
}

// Match the existing per-unit discount rounding. A nominal percentage that
// rounds to no actual saving is not an offer.
export function discountLimit(
  price: string,
  cost: string,
  digits: number,
  usual: string,
  expected: string,
) {
  const sell = readAmount(price, digits);
  const expense = readAmount(cost, digits);
  if (
    !sell ||
    expense === null ||
    expense >= sell ||
    !/^([1-9]\d{0,5})$/.test(usual) ||
    !/^([1-9]\d{0,5})$/.test(expected)
  )
    return null;
  const target = BigInt(sell - expense) * BigInt(usual);
  const quantity = BigInt(expected);
  // The rounded price decreases monotonically with the percentage.
  let low = 0,
    high = 100;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    const offer = offerEstimate(price, cost, String(mid), digits)!;
    if (BigInt(offer.profit) * quantity >= target) low = mid;
    else high = mid;
  }
  const offer = offerEstimate(price, cost, String(low), digits);
  if (!offer || offer.discounted >= sell) return null;
  // Distinguish an unrepresentable total from a genuinely unprofitable offer.
  if (!compareOffer(price, cost, String(low), digits, usual, expected))
    return undefined;
  return { percent: low, price: offer.discounted };
}

// The invoice count is the denominator. A receipt can carry more than one reduction.
export function discountStats({
  bills,
  discounts,
}: Pick<BusinessInsights, "bills" | "discounts">) {
  if (
    !discounts ||
    discounts.bills > bills ||
    (discounts.bills === 0) !== (discounts.amountMinor === 0)
  )
    return null;
  const count = BigInt(discounts.bills);
  return {
    spend: discounts.amountMinor,
    discounted: discounts.bills,
    bills,
    share: bills ? discounts.bills / bills : null,
    average: count
      ? Number((BigInt(discounts.amountMinor) + count / 2n) / count)
      : null,
  };
}
