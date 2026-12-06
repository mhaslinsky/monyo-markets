import { authRoute } from "../../../auth.ts";

export const POST = authRoute("logout");
export const GET = POST;
export const HEAD = POST;
