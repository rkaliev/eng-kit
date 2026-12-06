import { createServer } from "node:http";
import { getSession, setSession } from "./session.ts";

createServer((req, res) => {
	const id = req.headers.cookie?.match(/sid=([\w-]+)/)?.[1] ?? crypto.randomUUID();
	const session = getSession(id) ?? { userId: "guest", cart: [] };
	setSession(id, session);
	res.setHeader("set-cookie", `sid=${id}; HttpOnly`);
	res.end(JSON.stringify(session));
}).listen(8080);
