import { authRoute } from "../../../auth.ts";

const handle = authRoute("logout");

export {
  handle as GET,
  handle as HEAD,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
  handle as OPTIONS,
};
