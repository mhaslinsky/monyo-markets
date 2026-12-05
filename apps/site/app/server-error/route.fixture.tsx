import { connection } from "next/server";

export async function GET() {
  await connection();
  throw new Error("Server error fixture");
}
