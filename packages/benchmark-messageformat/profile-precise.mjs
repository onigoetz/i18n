#!/usr/bin/env node
// Precise profile of @onigoetz/messageformat against its workspace build (dist/esm, unminified).
// Run `yarn build` first. See profile-utils.mjs for the flags.
//
// Parsing and rendering are profiled separately because they have very different hot paths.

import { dateFormatter, numberFormatter } from "@onigoetz/intl-formatters";
import makePlural from "@onigoetz/make-plural";
import { createRenderer, parse } from "@onigoetz/messageformat";
import { profileAll } from "../../profile-utils.mjs";

const pluralRules = {
  cardinal: {
    "pluralRule-count-one": "i = 1 and v = 0 @integer 1",
    "pluralRule-count-other": " @integer 0, 2~16, 100, 1000, 10000",
  },
};

// Memoized so the profile shows rendering cost rather than plural compilation
const plurals = new Map();
const render = createRenderer(
  { locale: "en" },
  (_locale, type) => {
    if (!plurals.has(type)) plurals.set(type, makePlural(pluralRules[type]));
    return plurals.get(type);
  },
  (locale, options, value) => numberFormatter(locale, options)(value),
  (locale, options, value) => dateFormatter(locale, options)(value),
);

// Same inputs as benchmark.js
const messages = [
  ["Simple String", "Hello, world!", {}],
  ["With one variable", "Hello, {name}!", { name: "John" }],
  [
    "With plurals",
    "Yo, {firstName} {lastName} has {numBooks} {numBooks, plural, one {book} other {books}}.",
    { firstName: "John", lastName: "Constantine", numBooks: 5 },
  ],
  [
    "With select and plurals",
    `{gender_of_host, select,
  female {{num_guests, plural, offset:1
    =0 {{host} does not give a party.}
    =1 {{host} invites {guest} to her party.}
    =2 {{host} invites {guest} and one other person to her party.}
    other {{host} invites {guest} and # other people to her party.}}}
  male {{num_guests, plural, offset:1
    =0 {{host} does not give a party.}
    =1 {{host} invites {guest} to his party.}
    =2 {{host} invites {guest} and one other person to his party.}
    other {{host} invites {guest} and # other people to his party.}}}
  other {{num_guests, plural, offset:1
    =0 {{host} does not give a party.}
    =1 {{host} invites {guest} to their party.}
    =2 {{host} invites {guest} and one other person to their party.}
    other {{host} invites {guest} and # other people to their party.}}}
}`,
    {
      gender_of_host: "male",
      num_guests: 3,
      host: "Lucifer",
      guest: "John Constantine",
    },
  ],
];

await profileAll({
  isOwn: ({ url }) => url.includes("/packages/messageformat/"),
  scenarios: messages.flatMap(([name, message, values]) => {
    const tokens = parse(message);
    return [
      { name: `parse: ${name}`, run: () => parse(message).length },
      { name: `render: ${name}`, run: () => render(tokens, values) },
    ];
  }),
});
