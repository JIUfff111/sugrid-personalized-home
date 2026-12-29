import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.SUGRID_WINDOWS_BUILD === "1" ? "standalone" : undefined,
  devIndicators: false,
  serverExternalPackages: ["exceljs", "yauzl", "saxes", "jszip"],
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
