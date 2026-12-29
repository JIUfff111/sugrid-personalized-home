import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ["exceljs", "yauzl", "saxes", "jszip"],
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
