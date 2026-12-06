#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { STYLESHEET } from "../src/site-lobby-style.ts";

writeFileSync(new URL("../apps/site/public/site.css", import.meta.url), STYLESHEET);
