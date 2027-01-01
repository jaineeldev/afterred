import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

/**
 * What the window may load. The built app gets only its own files: no network, no inline scripts, nothing
 * embedded. While developing, Vite needs inline code and a local connection to refresh the window.
 */
const POLICY = {
  build: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'",
  dev: "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self' ws://localhost:*; base-uri 'none'; form-action 'none'",
};

const contentPolicy = (): Plugin => ({
  name: "content-policy",
  transformIndexHtml: (_html, ctx) => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: ctx.server ? POLICY.dev : POLICY.build }, injectTo: "head-prepend" },
  ],
});

export default defineConfig({
  main: {},
  renderer: {
    plugins: [react(), contentPolicy()],
    // Small images would become data: links, which the policy above doesn't allow.
    build: { assetsInlineLimit: 0 },
  },
});
