import { render } from "preact";
import { App } from "./app";
import "./theme.css";
import "./styles.css";

const root = document.getElementById("root");
if (root) render(<App />, root);
