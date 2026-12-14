import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Widget from "./components/Widget";
import "./styles.css";

// The desktop widget loads the same page as index.html#widget.
const isWidget = location.hash === "#widget";
// Before the first paint, so the widget never flashes a dark box.
if (isWidget) document.documentElement.classList.add("widget");

createRoot(document.getElementById("root")!).render(<StrictMode>{isWidget ? <Widget /> : <App />}</StrictMode>);
