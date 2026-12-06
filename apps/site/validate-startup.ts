import { registerNodeServer } from "./instrumentation-node.ts";

// Next normalizes PORT before it registers instrumentation.
registerNodeServer();
