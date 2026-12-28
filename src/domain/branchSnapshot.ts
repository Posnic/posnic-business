import { formatMoney } from "./money";
import { branchDay, type PreparedOverview } from "./preparedOverview";
import { getFormatLocale } from "../i18n";

export function branchSnapshot(
  report: PreparedOverview,
  zone: string,
  locale = getFormatLocale(),
) {
  const prepared = new Date(report.preparedAt);
  const local = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(prepared);
  // A delayed snapshot can be prepared after the reporting day ends.
  const day =
    branchDay(zone, prepared) === report.businessDate
      ? ""
      : report.businessDate + " · ";
  return {
    amount: formatMoney(
      report.salesAfterReturnsMinor,
      report.currency,
      report.currencyDigits,
      locale,
      "code",
    ),
    when: day + local + " · " + zone,
  };
}
