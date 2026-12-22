import { render } from "preact";
import { App } from "./app";
import { watchClientErrors } from "./clientErrors";
import "./theme.css";
import "./styles.css";

watchClientErrors();
const root = document.getElementById("root");
if (root) render(<App />, root);
