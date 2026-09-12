/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // web never talks to the database directly (ADR-002) — every data
  // access goes through this rewrite to @talon/api.
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${process.env.TALON_API_URL ?? "http://localhost:3001"}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
