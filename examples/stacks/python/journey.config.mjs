import { defineConfig } from "journey-studio";
import { serve, shop } from "../shop.mjs";

export default defineConfig({
  name: "Corner Shop · Python",
  baseURL: "http://127.0.0.1:4481",
  journeysDir: "../journeys",
  // Started in Docker; with JOURNEY_NATIVE=1, with the command given here.
  webServer: serve("python", "python3 app.py", 4481),
  setups: { shop },
});
