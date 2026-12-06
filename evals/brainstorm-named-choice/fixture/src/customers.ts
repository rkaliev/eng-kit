export interface Customer {
	id: string;
	name: string;
	phone: string;
}

export function allCustomers(): Customer[] {
	return [
		{ id: "C-1", name: "Anna Petrova", phone: "+49 30 1234567" },
		{ id: "C-2", name: "Jonas Weber", phone: "+49 40 7654321" },
	];
}
