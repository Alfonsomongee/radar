import type { NextConfig } from "next";

// Every page reads the session (single-user private app, RLS on all tables), so pages
// render per request; Cache Components would only add Suspense boundaries for nothing.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
