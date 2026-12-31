// Expand only user input. Stored sessions and server handoffs must supply an origin.
export function shopAddress(value: string): string | null {
  const match =
    /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.posnic\.io)?\/?$/i.exec(
      value.trim(),
    );
  return match?.[1] ? `https://${match[1].toLowerCase()}.posnic.io` : null;
}

export function communityOrigin(value: string) {
  const url = new URL(value.trim());
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new Error(
      "Use a secure HTTPS server origin without a path or credentials.",
    );
  return url.origin;
}
