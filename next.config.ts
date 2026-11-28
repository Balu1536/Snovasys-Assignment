import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep pg and optional pg-native external on the server bundle
  serverExternalPackages: ["pg", "pg-native"],
};

export default nextConfig;
