/** Pull the bearer token from an API request's Authorization header ("" when absent). */
export function extractToken(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7) : "";
}
