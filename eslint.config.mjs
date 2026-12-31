import next from "eslint-config-next/core-web-vitals";
const config = [
  ...next,
  {
    ignores: [
      ".wrangler/**",
      ".next/**",
      ".open-next/**",
      "public/**",
      "native/www/**", "native/android/**", "native/ios/**",
      "next-env.d.ts",
    ],
  },
  { rules: { "@next/next/no-img-element": "off" } },
];
export default config;
