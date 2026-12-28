// electron.vite.config.ts
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";
var __electron_vite_injected_dirname = "/Users/mac/newQQLink/qqlink_h5-electron-bridge";
var electron_vite_config_default = defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__electron_vite_injected_dirname, "electron/main/index.ts")
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__electron_vite_injected_dirname, "electron/preload/index.ts"),
          "bridge-preload": resolve(__electron_vite_injected_dirname, "electron/preload/bridge-preload.ts")
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
          // preload 被 Electron 以单文件 CJS 加载，多入口的共享模块不能拆到 chunks/，
          // 否则 webview 会报 "module not found: ./chunks/xxx.cjs"
          manualChunks: void 0
        }
      }
    }
  },
  renderer: {
    root: ".",
    resolve: {
      alias: {
        "@": resolve(__electron_vite_injected_dirname, "src")
      }
    },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__electron_vite_injected_dirname, "index.html")
        }
      }
    }
  }
});
export {
  electron_vite_config_default as default
};
