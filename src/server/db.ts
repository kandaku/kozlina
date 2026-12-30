import { PrismaClient } from "@prisma/client";
export const db = new PrismaClient();
export class Fault extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = "REQUEST_FAILED",
  ) {
    super(message);
  }
}
