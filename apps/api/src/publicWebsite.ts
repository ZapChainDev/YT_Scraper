import { promises as dns } from "node:dns";
import { request as httpRequest } from "node:http";
import { isIP, type LookupFunction } from "node:net";
import { request as httpsRequest } from "node:https";
import type { YouTubeEmailSource } from "./youtube.js";

export type PublicEmailCandidate = {
  email: string;
  sourceUrl: string;
  collectionMethod:
    | "youtube_channel_description"
    | "youtube_video_description"
    | "linked_website";
};

export type PublicPage = {
  url: string;
  status: number;
  contentType: string;
  body: string;
};

type PublicPageLoader = (url: string) => Promise<PublicPage>;

const emailPattern =
  /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi;
const blockedWebsiteHosts = [
  "youtube.com",
  "youtu.be",
  "instagram.com",
  "facebook.com",
  "tiktok.com",
  "twitter.com",
  "x.com",
  "linkedin.com",
];
const maxWebsiteBytes = 1_000_000;

function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [first, second, third] = address.split(".").map(Number);
  if (first === undefined || second === undefined || third === undefined) return false;
  if (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 &&
      (second === 168 ||
        (second === 0 && (third === 0 || third === 2)) ||
        (second === 88 && third === 99))) ||
    (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) ||
    (first === 203 && second === 0 && third === 113)
  ) {
    return false;
  }
  return true;
}

function normalizePublicUrl(input: string): URL {
  const url = new URL(input);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.port !== "" &&
      url.port !== (url.protocol === "https:" ? "443" : "80")) ||
    url.hostname.endsWith(".localhost") ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".local")
  ) {
    throw new Error("URL is not an allowed public web address.");
  }
  url.hash = "";
  return url;
}

async function publicIpv4For(hostname: string): Promise<string> {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  const ipv4Records = records.filter((record) => record.family === 4);
  if (
    ipv4Records.length === 0 ||
    ipv4Records.some((record) => !isPublicIpv4(record.address))
  ) {
    throw new Error("Website host does not resolve exclusively to public IPv4 addresses.");
  }
  return ipv4Records[0].address;
}

function requestPinnedPage(url: URL, address: string): Promise<PublicPage> {
  return new Promise((resolve, reject) => {
    const requestFunction = url.protocol === "https:" ? httpsRequest : httpRequest;
    const pinnedLookup: LookupFunction = (_hostname, _options, callback) => {
      callback(null, address, 4);
    };
    const request = requestFunction(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          accept: "text/html,text/plain;q=0.9",
          "user-agent": "TruckerReachCRM/1.0",
        },
        lookup: pinnedLookup,
        servername: url.hostname,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        const contentType = response.headers["content-type"] ?? "";
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          response.resume();
          resolve({ url: new URL(location, url).href, status, contentType, body: "" });
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        response.on("data", (chunk: Buffer | string) => {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buffer.length;
          if (totalBytes > maxWebsiteBytes) {
            request.destroy(new Error("Website page exceeds the size limit."));
            return;
          }
          chunks.push(buffer);
        });
        response.on("end", () => {
          resolve({
            url: url.href,
            status,
            contentType: String(contentType),
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    request.setTimeout(8_000, () => {
      request.destroy(new Error("Website request timed out."));
    });
    request.on("error", reject);
    request.end();
  });
}

async function loadPublicPage(input: string): Promise<PublicPage> {
  let url = normalizePublicUrl(input);
  const originalHostname = url.hostname;
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    if (url.hostname !== originalHostname) {
      throw new Error("Cross-site redirects are not followed.");
    }
    const address = await publicIpv4For(url.hostname);
    const result = await requestPinnedPage(url, address);
    if (![301, 302, 303, 307, 308].includes(result.status)) return result;
    if (redirects === 3) throw new Error("Website redirect limit reached.");
    const nextUrl = normalizePublicUrl(result.url);
    if (url.protocol === "https:" && nextUrl.protocol !== "https:") {
      throw new Error("HTTPS-to-HTTP redirects are not followed.");
    }
    url = nextUrl;
  }
  throw new Error("Website redirect limit reached.");
}

function cleanEmailCandidate(input: string): string | null {
  const email = input.toLowerCase().replace(/^[.]+|[.]+$/g, "");
  if (
    email.length > 254 ||
    email.startsWith(".") ||
    email.includes("..") ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)
  ) {
    return null;
  }
  return email;
}

export function extractPublicEmails(content: string): string[] {
  const publicHtml = content
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const visibleText = publicHtml
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&");
  const emails = new Set<string>();
  for (const match of publicHtml.matchAll(/mailto:([^"'?\s>]+)/gi)) {
    const email = cleanEmailCandidate(match[1]);
    if (email) emails.add(email);
  }
  for (const match of visibleText.matchAll(emailPattern)) {
    const email = cleanEmailCandidate(match[0]);
    if (email) emails.add(email);
  }
  return [...emails];
}

function linkedWebsites(sources: YouTubeEmailSource[]): URL[] {
  const websites = new Map<string, URL>();
  for (const source of sources) {
    const links = source.text.match(/(?:https?:\/\/|www\.)[^\s<>"'`]+/gi) ?? [];
    for (const link of links) {
      const trimmed = link.replace(/[),.;!?]+$/g, "");
      try {
        const url = normalizePublicUrl(
          trimmed.toLowerCase().startsWith("www.") ? `https://${trimmed}` : trimmed,
        );
        const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
        if (
          blockedWebsiteHosts.some(
            (blocked) => hostname === blocked || hostname.endsWith(`.${blocked}`),
          )
        ) {
          continue;
        }
        if (!websites.has(url.origin)) websites.set(url.origin, url);
      } catch {
        continue;
      }
      if (websites.size >= 4) break;
    }
    if (websites.size >= 4) break;
  }
  return [...websites.values()];
}

type RobotsRule = { allow: boolean; path: string };
type RobotsGroup = { agents: string[]; rules: RobotsRule[] };

function parseRobots(body: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let agents: string[] = [];
  let rules: RobotsRule[] = [];
  const saveGroup = () => {
    if (agents.length > 0) groups.push({ agents, rules });
    agents = [];
    rules = [];
  };
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0].trim();
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "user-agent") {
      if (rules.length > 0) saveGroup();
      agents.push(value.toLowerCase());
    } else if (
      (field === "allow" || field === "disallow") &&
      agents.length > 0 &&
      value
    ) {
      rules.push({ allow: field === "allow", path: value });
    }
  }
  saveGroup();
  return groups;
}

function robotsRuleMatches(rule: string, pathname: string): boolean {
  const anchored = rule.endsWith("$");
  const pattern = anchored ? rule.slice(0, -1) : rule;
  const expression = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${expression}${anchored ? "$" : ""}`).test(pathname);
}

function robotsAllows(groups: RobotsGroup[], pathname: string): boolean {
  const specific = groups.filter((group) =>
    group.agents.some((agent) => agent !== "*" && "truckerreachcrm".includes(agent)),
  );
  const selected =
    specific.length > 0
      ? specific
      : groups.filter((group) => group.agents.includes("*"));
  const matchingRules = selected
    .flatMap((group) => group.rules)
    .filter(({ path }) => robotsRuleMatches(path, pathname))
    .sort((left, right) => {
      const lengthDifference =
        right.path.replace(/[*$]/g, "").length -
        left.path.replace(/[*$]/g, "").length;
      if (lengthDifference !== 0) return lengthDifference;
      return Number(right.allow) - Number(left.allow);
    });
  if (matchingRules.length === 0) return true;
  return matchingRules[0].allow;
}

function contactPage(html: string, pageUrl: string): URL | null {
  const baseUrl = new URL(pageUrl);
  const anchors = html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi);
  for (const anchor of anchors) {
    const href = anchor[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    const label = `${href} ${anchor[2].replace(/<[^>]+>/g, " ")}`;
    if (!/\b(contact|about|business)\b/i.test(label)) continue;
    try {
      const url = normalizePublicUrl(
        new URL(href.replace(/&amp;/gi, "&"), baseUrl).href,
      );
      if (url.origin === baseUrl.origin && url.href !== baseUrl.href) return url;
    } catch {
      continue;
    }
  }
  return null;
}

export class PublicWebsiteEmailCollector {
  constructor(private readonly pageLoader: PublicPageLoader = loadPublicPage) {}

  async collect(
    sources: YouTubeEmailSource[],
  ): Promise<{ emails: PublicEmailCandidate[]; warnings: string[] }> {
    const emails = new Map<string, PublicEmailCandidate>();
    const warnings: string[] = [];
    const robotsCache = new Map<string, Promise<RobotsGroup[]>>();

    const readRobots = (origin: string) => {
      let robots = robotsCache.get(origin);
      if (!robots) {
        robots = this.pageLoader(new URL("/robots.txt", origin).href).then((page) => {
          if (new URL(page.url).hostname !== new URL(origin).hostname) {
            throw new Error("Robots policy redirected to a different host.");
          }
          if (page.status === 404) return [];
          if (page.status < 200 || page.status >= 300) {
            throw new Error(`Robots policy returned HTTP ${page.status}.`);
          }
          return parseRobots(page.body);
        });
        robotsCache.set(origin, robots);
      }
      return robots;
    };

    for (const website of linkedWebsites(sources)) {
      try {
        const robots = await readRobots(website.origin);
        if (!robotsAllows(robots, website.pathname)) {
          warnings.push(`The linked website does not permit checking ${website.pathname}.`);
          continue;
        }
        const homepage = await this.pageLoader(website.href);
        const homepageUrl = new URL(homepage.url);
        if (
          homepage.status < 200 ||
          homepage.status >= 300 ||
          !/^(text\/html|text\/plain)\b/i.test(homepage.contentType)
        ) {
          warnings.push(`Could not read linked website ${website.origin}.`);
          continue;
        }
        for (const email of extractPublicEmails(homepage.body)) {
          if (!emails.has(email)) {
            emails.set(email, {
              email,
              sourceUrl: homepageUrl.href,
              collectionMethod: "linked_website",
            });
          }
        }

        const contact = contactPage(homepage.body, homepageUrl.href);
        if (!contact) continue;
        if (!robotsAllows(robots, contact.pathname)) {
          warnings.push(`The linked contact page on ${website.origin} is disallowed.`);
          continue;
        }
        const contactResponse = await this.pageLoader(contact.href);
        if (
          contactResponse.status < 200 ||
          contactResponse.status >= 300 ||
          !/^(text\/html|text\/plain)\b/i.test(contactResponse.contentType)
        ) {
          warnings.push(`Could not read the public contact page on ${website.origin}.`);
          continue;
        }
        for (const email of extractPublicEmails(contactResponse.body)) {
          if (!emails.has(email)) {
            emails.set(email, {
              email,
              sourceUrl: contactResponse.url,
              collectionMethod: "linked_website",
            });
          }
        }
      } catch {
        warnings.push(`Could not safely inspect linked website ${website.origin}.`);
      }
    }

    return { emails: [...emails.values()], warnings };
  }
}

export function extractYouTubeDescriptionEmails(
  sources: YouTubeEmailSource[],
): PublicEmailCandidate[] {
  const emails = new Map<string, PublicEmailCandidate>();
  for (const source of sources) {
    for (const email of extractPublicEmails(source.text)) {
      if (!emails.has(email)) {
        emails.set(email, {
          email,
          sourceUrl: source.sourceUrl,
          collectionMethod: source.collectionMethod,
        });
      }
    }
  }
  return [...emails.values()];
}
