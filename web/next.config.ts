import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  output: "standalone",
  // Permite vários `next dev` em paralelo na mesma pasta (cada um com a sua pasta de build).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Só para `npm run dev`: em Docker é o nginx que encaminha estes caminhos.
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    const api = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
    return [
      { source: "/api/:path*", destination: `${api}/api/:path*` },
      { source: "/uploads/:path*", destination: `${api}/uploads/:path*` },
      // O Next retira a barra final, que o Socket.IO exige.
      { source: "/socket.io", destination: `${api}/socket.io/` },
    ];
  },
};

export default nextConfig;
