// The Corner Shop's scenario, shared by every stack in this folder: the same keys, the same journeys, whatever the app
// is written in. Nothing here seeds anything; the app does, at its one scenario address (see README.md).
import { fromApp } from "journey-studio";

/**
 * How a stack's app is started, as the `webServer` of its journey.config.mjs.
 * Docker is how these apps are delivered and how they are run here; native is for working on one of them.
 */
export function serve(stack, native, port) {
  // The scenario address exists only when the app is started with a service token; the Studio sends the same one.
  const JOURNEY_TOKEN = process.env.JOURNEY_TOKEN ?? "example-token";
  if (process.env.JOURNEY_NATIVE === "1") return { command: native, env: { PORT: String(port), JOURNEY_TOKEN }, timeout: 180000 };
  // `docker compose up --build <stack>` in the foreground, taken down again when the Studio stops the command (see
  // serve.mjs). The first build pulls images, so it is given time.
  return { command: `node ../serve.mjs ${stack}`, env: { JOURNEY_TOKEN }, timeout: 300000 };
}

export const shop = {
  label: "Corner Shop",
  description: "A shopper, their list, and where they are billed.",
  fields: [
    { key: "shopper", label: "Shopper", type: "text", default: "Robin" },
    { key: "signedIn", label: "Starts signed in", type: "boolean", default: true },
    { key: "country", label: "Country", type: "select", options: ["PL", "DE", "SE"], default: "PL" },
    {
      key: "billing",
      label: "Billing",
      type: "group",
      fields: [
        {
          key: "prefill",
          label: "Prefill",
          type: "group",
          // Unless a scenario says otherwise, the checkout is prefilled with the shopper's own country.
          fields: [{ key: "country", label: "Country", type: "text", default: "{{country}}" }],
        },
      ],
    },
    {
      key: "items",
      label: "On the list",
      type: "list",
      itemLabel: "item",
      default: [],
      fields: [
        { key: "name", label: "Item", type: "text" },
        { key: "aisle", label: "Aisle", type: "select", options: ["Produce", "Dairy", "Bakery"], default: "Produce" },
      ],
    },
  ],
  provides: {
    "user.email": { label: "Shopper's email" },
    "user.password": { label: "Shopper's password", secret: true },
  },
  summarize: (v) => `${v.shopper} · ${v.signedIn ? "signed in" : "signed out"} · ${v.country} · ${v.items?.length ?? 0} on the list`,
  // A real project takes the service token from its secret store.
  ...fromApp({ token: () => process.env.JOURNEY_TOKEN ?? "example-token" }),
};
