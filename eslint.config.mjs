import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "no-console": ["warn", { allow: ["warn", "error"] }],
      // Read configuration through src/config, never process.env directly.
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "Use @/config/env or @/config/env.client." },
      ],
    },
  },
  {
    // Places that legitimately read process.env or print to the console.
    files: ["src/config/**", "src/lib/logging/**", "scripts/**", "prisma/**", "tests/**", "*.config.*"],
    rules: { "no-restricted-properties": "off", "no-console": "off" },
  },
  {
    // Client Components must never import server-only infrastructure.
    files: ["src/components/**/*.tsx", "src/app/**/error.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/db", "@/lib/db/*", "@/server/*", "@/config/env"],
              message: "Server-only module.",
            },
            { group: ["@/generated/*"], message: "Prisma client is server-only." },
          ],
        },
      ],
    },
  },
  prettier,
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts", "src/generated/**"]),
]);

export default eslintConfig;
