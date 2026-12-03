import { defineConfig } from "journey-studio";
import { serve, shop } from "../shop.mjs";

export default defineConfig({
  name: "Corner Shop · Node",
  baseURL: "http://127.0.0.1:4484",
  journeysDir: "../journeys",
  // Started in Docker; with JOURNEY_NATIVE=1, with the command given here.
  webServer: serve("node", "node server.mjs", 4484),
  setups: { shop },
});
