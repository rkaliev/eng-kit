export interface Order {
	id: string;
	customer: string;
	totalMinor: number;
	currency: string;
	createdAt: string;
}

export function listOrders(): Order[] {
	return [
		{ id: "A-1001", customer: "Northwind Cafe", totalMinor: 125050, currency: "EUR", createdAt: "2026-11-30T09:12:00Z" },
		{ id: "A-1002", customer: "Blue Fern Bakery", totalMinor: 9900, currency: "EUR", createdAt: "2026-11-30T10:40:00Z" },
		{ id: "A-1003", customer: "Kettle & Co", totalMinor: 43000, currency: "EUR", createdAt: "2026-12-01T08:05:00Z" },
	];
}
