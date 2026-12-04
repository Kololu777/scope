import { createRoot } from "react-dom/client";
import "./style.css";
import { Counter } from "./CounterApp";

createRoot(document.getElementById("root")!).render(<Counter />);
