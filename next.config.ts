import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets the dev server accept requests from this LAN address, so the site can
  // be opened on a phone on the same network.
  allowedDevOrigins: ["10.0.0.27"],
};

export default nextConfig;
