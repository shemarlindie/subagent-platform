import { networkInterfaces } from "node:os";

/** Accept only plain loopback HTTP origins for local service discovery. */
export function parseLoopbackOrigin(origin: string) {
  const url = URL.parse(origin);

  if (
    url?.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    return undefined;
  }

  return url;
}

/** LAN origins are explicit interface addresses, never arbitrary request Host values. */
export function networkOrigins(port: number) {
  return [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((addresses) =>
        (addresses ?? [])
          .filter((address) => address.family === "IPv4" && !address.internal)
          .map((address) => `http://${address.address}:${port}`),
      ),
    ),
  ];
}
