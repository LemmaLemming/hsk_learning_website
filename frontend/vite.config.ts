import { defineConfig } from "vite";

export default defineConfig({
  // Capacitor's deployment target includes iOS 15.
  build: { target: ["es2022", "safari15"] },
});
