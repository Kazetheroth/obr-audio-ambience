import { resolve } from "path";
import { defineConfig } from "vite";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

export default defineConfig({
  server: {
    port: 5173,
    host: "0.0.0.0",
    cors: true,
    headers: corsHeaders
  },
  preview: {
    port: 5173,
    host: "0.0.0.0",
    cors: true,
    headers: corsHeaders
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
      },
    },
  },
});
