import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import pkg from "./package.json";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // 对外显示的四段版本号。Tauri 自己的版本号只能写三段，见 package.json 的 displayVersion。
  define: { __APP_VERSION__: JSON.stringify(pkg.displayVersion ?? "") },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
