import { render } from "preact";
import { App } from "./app";
import "../theme.css";
import "./whatsNew.css";

const root = document.getElementById("root");
if (root) render(<App />, root);
