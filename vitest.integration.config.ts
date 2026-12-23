import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    pool: "threads",
    hookTimeout: 60_000,
    testTimeout: 60_000,
    include: ["test/integration/**/*.integration.test.ts"],
    server: {
      deps: {
        inline: [
          /@majikah\/majik-key/,
          /@majikah\/majik-contact/,
          /@majikah\/majik-signature/,
        ],
      },
    },
  },
});
