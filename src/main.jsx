import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import GroupBuyOptimizer from "./GroupBuyOptimizer.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <GroupBuyOptimizer />
  </StrictMode>
);
