import type { Page } from "@playwright/test";

/** The sizes the shop is tested on. Its layout changes at 640, 900 and 1100 pixels, so each part has one. */
export const screens = {
  smallPhone: { width: 360, height: 740 },
  phone: { width: 412, height: 839 },
  tablet: { width: 820, height: 1180 },
  smallLaptop: { width: 1024, height: 768 },
  laptop: { width: 1280, height: 720 },
  desktop: { width: 1920, height: 1080 },
} as const;

/** The same limit as the shop: below 640 pixels it shows its phone layout. */
export const onPhone = (page: Page) => page.viewportSize()!.width < 640;
