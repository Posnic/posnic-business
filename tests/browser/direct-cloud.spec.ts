import { test, expect } from "@playwright/test";

for (const mode of ["Cloud", "Community", "Shop"])
  test(`one ${mode} sign-in tap opens approval and cancel permits a fresh request`, async ({
    page,
    context,
  }) => {
    const cloud = mode === "Cloud";
    const shop = mode === "Shop";
    const origin = cloud
      ? "https://www.posnic.com"
      : shop
        ? "https://north-2.posnic.io"
        : "https://shop.example.com";
    const signIn = cloud ? "Continue with Posnic Cloud" : "Sign in securely";
    let requests = 0;
    await context.route(origin + "/api/business/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/authorize")) {
        await route.fulfill({
          contentType: "text/html",
          body: "<h1>Approve Business device</h1>",
        });
        return;
      }
      let body: unknown;
      if (path.endsWith("/discovery"))
        body = {
          product: "posnic-business",
          apiVersion: 1,
          issuer: origin,
          authorization: cloud ? "business-cloud-pkce-v1" : "business-pkce-v1",
          audience: "posnic-business",
          reporting: "unavailable",
        };
      else if (path.endsWith("/requests")) {
        requests++;
        expect(route.request().postDataJSON().codeChallenge).toMatch(
          /^[\w-]{43}$/,
        );
        const request = String(requests).repeat(43);
        body = {
          request,
          authorizationUrl:
            origin + "/api/business/v1/authorize?request=" + request,
          expiresIn: 600,
          interval: 5,
        };
      } else body = { error: { code: "authorization_pending" } };
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/");
    if (!cloud) {
      await page
        .getByRole("button", { name: "Connect a shop or server" })
        .click();
      await page
        .getByRole("textbox", { name: "Shop name or HTTPS server address" })
        .fill(shop ? " North-2 " : origin);
      if (shop) {
        await expect(page.getByText(origin, { exact: true })).toBeVisible();
        expect(requests).toBe(0);
      }
    }
    const popupPromise = page.waitForEvent("popup");
    if (shop) await page.getByRole("textbox").press("Enter");
    else await page.getByRole("button", { name: signIn, exact: true }).click();
    const popup = await popupPromise;
    await expect(
      popup.getByRole("heading", { name: "Approve Business device" }),
    ).toBeVisible();
    expect(requests).toBe(1);
    const match = page.getByText("Match this code on the sign-in page");
    if (cloud) await expect(match).toHaveCount(0);
    else {
      await expect(match).toBeVisible();
      await expect(page.getByText("111111", { exact: true })).toBeInViewport();
    }
    await expect(page.getByText(origin, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Today" })).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: signIn,
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Explore sample business" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Reopen sign-in page" }),
    ).toBeInViewport({ ratio: 1 });
    await popup.close();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: signIn,
        exact: true,
      }),
    ).toBeEnabled();
    const secondPopup = page.waitForEvent("popup");
    await page.getByRole("button", { name: signIn, exact: true }).click();
    const second = await secondPopup;
    await expect(
      second.getByRole("heading", { name: "Approve Business device" }),
    ).toBeVisible();
    expect(requests).toBe(2);
    if (!cloud) {
      await expect(page.getByText("111111", { exact: true })).toHaveCount(0);
      await expect(page.getByText("222222", { exact: true })).toBeVisible();
    }
    await second.close();
  });

test("failed approval preparation can be cancelled without losing the server", async ({
  page,
}) => {
  const origin = "https://shop.example.com";
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route(origin + "/api/business/v1/discovery", (route) =>
    route.fulfill({
      json: {
        product: "posnic-business",
        apiVersion: 1,
        issuer: origin,
        authorization: "business-pkce-v1",
        audience: "posnic-business",
        reporting: "unavailable",
      },
    }),
  );
  await page.route(origin + "/api/business/v1/requests", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Connect a shop or server").click();
  const input = page.getByRole("textbox", {
    name: "Shop name or HTTPS server address",
  });
  await input.fill(origin);
  await button("Sign in securely").click();
  await expect(page.getByRole("alert")).toContainText(
    "Sign-in could not be completed",
  );
  await expect(button("Sign in securely")).toHaveCount(1);
  await expect(button("Cancel")).toBeInViewport({ ratio: 1 });
  await button("Cancel").click();
  await expect(input).toHaveValue(origin);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
