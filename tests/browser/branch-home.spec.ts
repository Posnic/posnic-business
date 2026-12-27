import { test, expect } from "@playwright/test";
import { sampleContext } from "../../src/data/sample";
import messages from "../../src/i18n/en.json";

test("Home shares matching timestamps only and clears unavailable branch amounts", async ({
  page,
  context,
}) => {
  test.skip(process.env.EXPO_PUBLIC_OWNER_PILOT !== "1", "pilot only");
  await page.setViewportSize({ width: 320, height: 568 });
  const origin = "https://owner.example.org",
    request = "r".repeat(43);
  const account = sampleContext("owner");
  account.branches[1]!.currency = "CAD";
  let mode: "shared" | "delayed" | "missing" | "offline" = "shared";
  const at = new Date().toISOString();
  await context.route(origin + "/api/business/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.split("/").pop();
    switch (endpoint) {
      case "discovery":
        return route.fulfill({
          json: {
            product: "posnic-business",
            apiVersion: 1,
            issuer: origin,
            authorization: "business-pkce-v1",
            audience: "posnic-business",
            reporting: "bounded-summary-v2",
            ...(url.searchParams.has("owner") ? { owner: "owner-v1" } : {}),
          },
        });
      case "requests":
        return route.fulfill({
          json: {
            request,
            authorizationUrl:
              origin + "/api/business/v1/authorize?request=" + request,
            expiresIn: 600,
            interval: 5,
          },
        });
      case "authorize":
        return route.fulfill({
          contentType: "text/html",
          body: "Synthetic consent",
        });
      case "token":
        return route.fulfill({
          json: {
            token: "pb1_" + "t".repeat(43),
            expiresAt: "2099-01-01T00:00:00.000Z",
            context: account,
          },
        });
      case "context":
        return route.fulfill({ json: account });
      case "summary":
        return route.fulfill({ status: 403, json: {} });
      case "overview": {
        const b = account.branches.find(
          (branch) => branch.id === url.searchParams.get("branchId"),
        )!;
        if (mode === "offline") return route.abort("internetdisconnected");
        if (mode === "missing" && b.id === "marina")
          return route.fulfill({ status: 503, json: {} });
        return route.fulfill({
          json: {
            schemaVersion: 2,
            metricDefinitionVersion: 2,
            businessId: account.businessId,
            branchIds: [b.id],
            businessDate: url.searchParams.get("businessDate"),
            currency: b.currency,
            currencyDigits: 2,
            billedSalesMinor: 10000,
            refundsMinor: 2500,
            salesAfterReturnsMinor: 7500,
            completedSales: 2,
            preparedAt: at,
            freshness: {
              state:
                mode === "delayed" && b.id === "marina" ? "delayed" : "partial",
              sourceUpdatedAt: null,
              checkedAt: at,
              complete: false,
            },
          },
        });
      }
      case "session":
        return route.fulfill({ json: { revoked: true } });
      default:
        return route.fulfill({ status: 404, json: {} });
    }
  });
  await page.goto("/");
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  await button(messages.community).click();
  await page.getByLabel(messages.serverAddress).fill(origin);
  const consent = context.waitForEvent("page");
  await button(messages.secureSignIn).click();
  await (await consent).waitForLoadState();
  await page.bringToFront();
  const first = button(/Central · INR\s*75\.00/),
    second = button(/Marina · CAD\s*75\.00/);
  await expect(first).toBeVisible({ timeout: 12000 });
  await expect(second).toBeVisible();
  await expect(page.getByText(/Asia\/Kolkata/)).toHaveCount(1);
  await expect(page.locator("body")).not.toContainText(
    /T\d\d:\d\d:\d\d\.\d{3}Z/,
  );
  const refresh = () => button(messages.refresh).click();
  mode = "delayed";
  await refresh();
  await expect(second).toHaveAccessibleName(/summary is delayed/);
  await expect(first).toHaveAccessibleName(/still be syncing/);
  mode = "missing";
  await refresh();
  await expect(page.getByText(messages.summaryUnavailable)).toHaveCount(1);
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  mode = "offline";
  await refresh();
  await expect(page.getByText(messages.summaryUnavailable)).toHaveCount(2);
  await expect(first).toHaveCount(0);
  await expect(second).toHaveCount(0);
  mode = "shared";
  await refresh();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await page.getByRole("tab", { name: "More" }).click();
  await button("Sign out").click();
  await expect(button(messages.community)).toBeVisible();
});
