import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the native canvas binding out of Webpack; it must load directly in Node.js.
  serverExternalPackages: ["@napi-rs/canvas", "pdfjs-dist"],
  // PDF.js loads its legacy worker at runtime. Include it in every serverless
  // function that parses uploaded PDF reports, not only the generic report route.
  outputFileTracingIncludes: {
    "/api/report": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    "/api/journal-detector": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    "/api/journal-fixed-charges": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
  webpack(config, { dev }) {
    // Emit the PDF.js worker as a separate browser asset instead of resolving it as a Node ESM external.
    config.module.rules.push({
      test: /pdf\\.worker\\.min\\.mjs$/,
      type: "asset/resource",
    });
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
