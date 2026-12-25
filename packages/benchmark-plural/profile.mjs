#!/usr/bin/env node
// Precise profile of @onigoetz/make-plural against its workspace build (dist/esm, unminified).
// Run `yarn workspace @onigoetz/make-plural build` first. See profile-utils.mjs for the flags.

import makePlural from "@onigoetz/make-plural";
import data from "test-cldr-data/supplemental_plurals.json" with {
  type: "json",
};
import { profileAll } from "../../profile-utils.mjs";

const cardinals = data.supplemental["plurals-type-cardinal"];
const locales = ["en", "fr", "ru", "ar", "pl", "cy"];

// Integers, decimals, and the negative and large values that hit the modulo branches
const values = [0, 1, 2, 3, 5, 11, 21, 22, 101, 1000000, 1.5, 0.1, -3];

const compiled = Object.fromEntries(
  locales.map((l) => [l, makePlural(cardinals[l])]),
);

let sink;

await profileAll({
  // The selectors are created with `new Function`, so they have no URL.
  // Builtins have no URL either but use scriptId 0.
  isOwn: ({ url, scriptId }) =>
    (url === "" && scriptId !== "0") || url.includes("/packages/make-plural/"),
  scenarios: [
    {
      name: "Compile rules",
      run: () => {
        for (const l of locales) sink = makePlural(cardinals[l]);
        return typeof sink;
      },
    },
    ...locales.map((l) => ({
      name: `Select ${l}`,
      run: () => {
        for (const v of values) sink = compiled[l](v);
        return sink;
      },
    })),
  ],
});
