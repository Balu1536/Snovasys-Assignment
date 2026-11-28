import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep pg native bindings external on the server bundle
  serverExternalPackages: ["pg"],
};

export default nextConfig;
