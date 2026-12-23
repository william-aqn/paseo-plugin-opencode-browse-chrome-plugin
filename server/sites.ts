/**
 * Sites as the settings and OpenCode Browse see them. `example.com` covers its subdomains. With a port, a site is that
 * one address and nothing else: this is how addresses on the person's own computer or network are allowed.
 */
import { BlockList, isIP } from "node:net";

const LOCAL = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const) {
  LOCAL.addSubnet(address, prefix);
}
for (const [address, prefix] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
] as const) {
  LOCAL.addSubnet(address, prefix, "ipv6");
}

/** Whether a tab with this address shows a website, and not a blank page or one of the browser's own. */
export const isWeb = (address: string) => /^https?:/.test(address);

const hostOf = (url: URL) => url.hostname.replace(/\.$/, "");
const portOf = (url: URL) => url.port || (url.protocol === "https:" ? "443" : "80");
const bare = (host: string) => host.replace(/^\[|\]$/g, "");

/** Whether an address is on this computer or its own network, judged by its name: nothing is looked up. */
export function isLocal(address: string): boolean {
  const host = hostOf(new URL(address));
  const version = isIP(bare(host));
  if (version) return LOCAL.check(bare(host), version === 6 ? "ipv6" : "ipv4");
  return !host.includes(".") || /\.(localhost|local|localdomain|lan|home|internal|intranet|corp|private|home\.arpa)$/.test(host);
}

/** The site to ask the person about before an address is opened. */
export function siteOf(address: string): string {
  const url = new URL(address);
  // Every port of a computer can be a different program.
  return isLocal(address) ? `${hostOf(url)}:${portOf(url)}` : hostOf(url).replace(/^www\./, "");
}

/** A site from the settings, with its name in the form browsers use; undefined when no address can have that name. */
function parse(site: string) {
  try {
    const host = hostOf(new URL(`http://${site}`));
    const port = /:(\d+)$/.exec(site)?.[1];
    return { host, port, exact: port !== undefined || isIP(bare(host)) > 0 || !host.includes(".") };
  } catch {
    return undefined;
  }
}

export function covers(site: string, address: string): boolean {
  const rule = parse(site);
  const url = new URL(address);
  if (!rule || !/^https?:$/.test(url.protocol) || (rule.port && rule.port !== portOf(url))) return false;
  const host = hostOf(url);
  return host === rule.host || (!rule.exact && host.endsWith(`.${rule.host}`));
}

/** Sites as browse's `allowedOrigins`. browse refuses to open anything when it cannot read one of them. */
export const origins = (sites: string[]) =>
  sites.flatMap((site) => {
    const rule = parse(site);
    if (!rule) return [];
    // browse reads `host:80` as any port, but a scheme with its usual port as just that one.
    if (rule.port === "80") return `http://${rule.host}`;
    return `${rule.exact ? "" : "*."}${rule.host}${rule.port ? `:${rule.port}` : ""}`;
  });
