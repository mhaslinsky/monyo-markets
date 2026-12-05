import { startSlack } from "./slack/index.ts";

await startSlack();
console.log("Bolt connected in Socket Mode");
