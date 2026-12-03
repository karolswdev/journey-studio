import { defineConfig } from "journey-studio";

export default defineConfig({
  name: "Corner Shop",
  baseURL: "http://127.0.0.1:4400",
  // Started for you when nothing answers at baseURL.
  webServer: { command: "node server.mjs" },
  setups: {
    shop: {
      label: "Shopper account",
      description: "Creates the shopper and their list before the app opens.",
      fields: [
        { key: "name", label: "Shopper", type: "text", default: "Robin" },
        { key: "signedIn", label: "Start signed in", type: "boolean", default: true },
        {
          key: "items",
          label: "On the list",
          type: "list",
          itemLabel: "item",
          fields: [
            { key: "name", label: "Item", type: "text" },
            { key: "aisle", label: "Aisle", type: "select", options: ["Produce", "Dairy", "Bakery", "Pantry"], default: "Produce" },
            { key: "done", label: "Bought", type: "boolean", default: false },
          ],
          default: [],
        },
      ],
      presets: {
        empty: { label: "Empty list", description: "Signed in with nothing on the list.", values: { name: "Robin", signedIn: true, items: [] } },
        weekly: {
          label: "Weekly shop",
          description: "Signed in with three things to buy.",
          values: {
            name: "Robin",
            signedIn: true,
            items: [
              { name: "Strawberries", aisle: "Produce", done: false },
              { name: "Oat milk", aisle: "Dairy", done: false },
              { name: "Sourdough", aisle: "Bakery", done: true },
            ],
          },
        },
        signedOut: { label: "Signed out", description: "An account exists, nobody is signed in.", values: { name: "Robin", signedIn: false, items: [] } },
      },
      provides: {
        "user.email": { label: "Shopper's email" },
        "user.password": { label: "Shopper's password", secret: true },
        "user.name": { label: "Shopper's name" },
      },
      summarize: (v) => `${v.name} · ${v.signedIn ? "signed in" : "signed out"} · ${v.items?.length ?? 0} on the list`,
      async prepare({ values, context }) {
        // A real project would call its test API here. The demo keeps everything in localStorage.
        const email = `${values.name.toLowerCase().replace(/\W+/g, ".")}.${Date.now().toString(36)}@example.test`;
        const password = "pw-" + Math.random().toString(36).slice(2, 10);
        const state = {
          users: [{ name: values.name, email, password }],
          session: values.signedIn ? email : null,
          items: values.items ?? [],
        };
        await context.addInitScript((s) => {
          if (!sessionStorage.getItem("seeded")) {
            localStorage.setItem("corner-shop", JSON.stringify(s));
            sessionStorage.setItem("seeded", "1");
          }
        }, state);
        return { vars: { "user.email": email, "user.password": password, "user.name": values.name } };
      },
    },
  },
});
