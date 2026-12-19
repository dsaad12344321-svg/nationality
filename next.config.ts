import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the native canvas binding out of Webpack; it must load directly in Node.js.
  serverExternalPackages: ["@napi-rs/canvas", "pdfjs-dist"],
  webpack(config, { dev }) {
    // PDF.js uses Web Workers and dynamic code generation. Next.js' eval-based
    // development source maps can trigger "Object.defineProperty called on non-object".
    // Use regular source maps in development to avoid the Webpack eval interop bug.
    if (dev) {
      config.devtool = "source-map";
    }
    return config;
  },
};

export default nextConfig;
