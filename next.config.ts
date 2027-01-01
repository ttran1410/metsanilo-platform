import type { NextConfig } from "next";
import { TEST_SITE_HOST } from "./src/lib/test-site";

/**
 * A private link's address holds its secret (ADR-0028), so its page is never listed by a search engine and never sends its
 * address on to another site. The page is dynamic, so Next.js already sends `Cache-Control: private, no-store`.
 */
const PRIVATE_PAGE_HEADERS = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  logging: { incomingRequests: { ignore: [/^\/(?:fi|en|api\/public)\/(?:picker|order)\//] } },
  experimental: {
    typedEnv: true,
  },
  async headers() {
    return [
      // The test site is public, so that testers can open it, and no search engine may list any of it (#1454).
      { source: "/:path*", has: [{ type: "host" as const, value: TEST_SITE_HOST }], headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/:locale(fi|en)/picker/:token*", headers: PRIVATE_PAGE_HEADERS },
      { source: "/:locale(fi|en)/order/:path*", headers: PRIVATE_PAGE_HEADERS },
      { source: "/api/public/picker/:path*", headers: PRIVATE_PAGE_HEADERS },
    ];
  },
};

export default nextConfig;
