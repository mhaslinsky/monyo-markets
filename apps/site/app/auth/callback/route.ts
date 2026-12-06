import { authRoute } from "../../../auth.ts";

export const GET = authRoute("callback");
export const HEAD = GET;
