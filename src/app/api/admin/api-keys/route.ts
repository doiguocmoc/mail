// API Keys disabled — uncomment to re-enable
// export { GET, POST, DELETE } from "./utils";

async function disabledApiKeys() {
	return Response.json({ error: "API keys are disabled" }, { status: 404 });
}

export const GET = disabledApiKeys;
export const POST = disabledApiKeys;
export const DELETE = disabledApiKeys;
