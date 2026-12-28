import { test, expect } from "@playwright/test";
import en from "../../src/i18n/en.json";
for (const [width, height] of [
  [393, 852],
  [412, 915],
  [320, 568],
] as const) {
  test(
    "Community feedback stays inline and visible at " + width + "px",
    async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      if (width === 320)
        await page.addStyleTag({
          content:
            "div[dir],input {font-size:22px!important;line-height:30px!important}",
        });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await expect(button(en.sample)).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("welcome.png") });
      await button(en.community).click();
      await expect(button(en.sample)).toHaveCount(0);
      const input = page.getByRole("textbox", { name: en.serverAddress });
      const signIn = button(en.secureSignIn);
      const error = page.getByRole("alert");
      async function check(text: string) {
        await expect(error).toHaveText(text);
        await expect(error).toBeInViewport({ ratio: 1 });
        const field = await input.boundingBox(),
          notice = await error.boundingBox(),
          buttonBox = await signIn.boundingBox();
        expect(field!.y + field!.height).toBeLessThanOrEqual(notice!.y + 1);
        expect(notice!.y + notice!.height).toBeLessThanOrEqual(
          buttonBox!.y + 1,
        );
        await expect(page.getByText(text, { exact: true })).toHaveCount(1);
      }
      await signIn.click();
      await check(en.invalidServer);
      await page.screenshot({ path: testInfo.outputPath("inline.png") });
      await input.fill("http://shop.example.com");
      await expect(error).toHaveCount(0);
      await input.press("Enter");
      await check(en.invalidServer);
      await page.route(
        "https://shop.example.com/api/business/v1/discovery",
        (route) => route.fulfill({ status: 404, json: {} }),
      );
      await input.fill("https://shop.example.com");
      await signIn.click();
      await check(en.serverUnsupported);
      await page.route(
        "https://shop.example.com/api/business/v1/discovery",
        (route) =>
          route.fulfill({
            status: 426,
            json: { error: { code: "https_required" } },
          }),
      );
      await signIn.click();
      await check(en.serverInvalidResponse);
      await button(en.back).click();
      await expect(error).toHaveCount(0);
      await expect(button(en.cloud)).toBeVisible();
      await expect(button(en.sample)).toBeVisible();
    },
  );
}
