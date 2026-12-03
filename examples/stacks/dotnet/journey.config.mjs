import { defineConfig } from "journey-studio";
import { serve, shop } from "../shop.mjs";

export default defineConfig({
  name: "Corner Shop · .NET",
  baseURL: "http://127.0.0.1:4483",
  journeysDir: "../journeys",
  // Started in Docker; with JOURNEY_NATIVE=1, with the command given here.
  webServer: serve("dotnet", "dotnet run --urls http://127.0.0.1:4483", 4483),
  setups: { shop },
});
