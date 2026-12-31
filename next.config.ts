import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    typedEnv: true,
  },
  headers: async () => [
    {
      // The address of an order's page is a secret (#1218): other websites, search engines and caches must not get it. Also sent when the page fails.
      source: "/:locale(fi|en)/order/:path*",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Cache-Control", value: "private, no-store" },
      ],
    },
  ],
};

export default nextConfig;
