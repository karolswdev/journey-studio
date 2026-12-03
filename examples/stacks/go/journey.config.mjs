import { defineConfig } from "journey-studio";
import { serve, shop } from "../shop.mjs";

export default defineConfig({
  name: "Corner Shop · Go",
  baseURL: "http://127.0.0.1:4482",
  journeysDir: "../journeys",
  // Started in Docker; with JOURNEY_NATIVE=1, with the command given here.
  webServer: serve("go", "go run .", 4482),
  setups: { shop },
});
