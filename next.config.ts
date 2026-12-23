import type { NextConfig } from "next";
import { adminPrivacyHeaders, securityHeaderEntries } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  experimental: {
    authInterrupts: true,
  },
  serverExternalPackages: ["@electric-sql/pglite", "pg", "qrcode"],
  async headers() {
    const security = securityHeaderEntries(process.env.NODE_ENV === "production");
    const adminPrivacy = adminPrivacyHeaders();
    return [
      {
        source: "/:path*",
        headers: security,
      },
      {
        source: "/admin",
        headers: adminPrivacy,
      },
      {
        source: "/admin/:path*",
        headers: adminPrivacy,
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        source: "/api/admin/:path*",
        headers: adminPrivacy,
      },
    ];
  },
};

export default nextConfig;
