/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { questloomApi } from "./server/vite-plugin.ts";

export default defineConfig({
  // Relative asset URLs, so a build runs from any static host or sub-folder (itch.io, Vercel, a USB stick).
  base: "./",
  // The game server's /api routes in `npm run dev` and `vite preview` (on Vercel, api/ serves them).
  plugins: [questloomApi()],
  build: {
    target: "es2022",
    // Phaser is ~1.2 MB minified and only the host screen loads it; phones never download it.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // Starts Postgres 18 in Docker for the game-server tests (they're skipped without Docker).
    globalSetup: ["tests/setup/postgres.ts"],
  },
});
