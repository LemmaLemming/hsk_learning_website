import "@fontsource/vt323/latin-400.css";
import "driver.js/dist/driver.css";
import "./style.css";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./contexts/AuthContext";

const container = document.getElementById("app");
if (!container) throw new Error("No #app element found");
createRoot(container).render(
  <BrowserRouter>
    <AuthProvider>
      <App />
    </AuthProvider>
  </BrowserRouter>
);
