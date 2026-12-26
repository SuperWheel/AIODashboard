import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { currentShell } from "./next/entry";
import "./styles.css";

// 按需加载：两套界面只会用到一套，互相的样式和字体也不会混进来
const Shell =
  currentShell() === "next"
    ? lazy(() => import("./next/boot"))
    : lazy(() => import("./App"));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <Shell />
    </Suspense>
  </React.StrictMode>
);
