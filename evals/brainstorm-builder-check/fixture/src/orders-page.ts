import { listOrders } from "./orders.ts";

/** Renders the orders page as a plain-text table (the back-office UI prints this). */
export function renderOrdersPage(): string {
	const rows = listOrders().map((o) => `${o.id}\t${o.customer}\t${(o.totalMinor / 100).toFixed(2)} ${o.currency}\t${o.createdAt}`);
	return ["ID\tCustomer\tTotal\tCreated", ...rows].join("\n");
}
