import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    pool: "threads",
    hookTimeout: 60000,
    testTimeout: 60000,
    include: ["test/**/*.test.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/cypress/**",
      "**/.{idea,git,cache,output,temp}/**",
      "test/integration/**",
    ],
    server: {
      deps: {
        // This tells Vitest to fix the missing extensions for this specific library on the fly
        inline: [
          /@majikah\/majik-key/,
          /@majikah\/majik-contact/,
          /@majikah\/majik-signature/,
        ],
      },
    },
  },
});
