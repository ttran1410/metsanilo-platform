import { eq } from "drizzle-orm";
import { orders } from "@/db/schema";

/** Put this in every query that counts orders, adds up money or litres, or says something about a customer: a test order counts nowhere (#1509). */
export const realOrder = eq(orders.isTest, false);
