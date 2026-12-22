import { render } from "preact";
import { App } from "./app";
import "../theme.css";
import "./connect.css";

const root = document.getElementById("root");
if (root) render(<App />, root);
