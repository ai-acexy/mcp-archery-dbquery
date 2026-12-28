import http from "node:http";

export type Target = { env: string; type: string; alias?: string };
type Instance = Target & { instance: string };
export type Config = ReturnType<typeof readConfig>;

function parseUrl(value: string, proxy = false) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(proxy ? "Invalid ARCHERY_HTTP_PROXY" : "Invalid ARCHERY_HOST");
  }
  if (url.search || url.hash || (proxy
    ? url.protocol !== "http:" || url.pathname !== "/"
    : !["http:", "https:"].includes(url.protocol) || url.username || url.password)) {
    throw new Error(proxy ? "Invalid ARCHERY_HTTP_PROXY" : "Invalid ARCHERY_HOST");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

export function readConfig(values: NodeJS.ProcessEnv) {
  function required(key: string) {
    const value = values[key]?.trim();
    if (!value || /[\s;\x00-\x1f\x7f]/.test(value)) throw new Error(`Missing or invalid ${key}`);
    return value;
  }

  if ((values.ARCHERY_VERSION ?? "legacy") !== "legacy") {
    throw new Error("Only ARCHERY_VERSION=legacy is supported");
  }
  const instances: Instance[] = [];
  const seen = new Set<string>();
  for (const key of Object.keys(values)) {
    if (!key.startsWith("ARCHERY_INSTANCE_")) continue;
    const match = /^archery_instance_([a-z0-9]+)_([a-z0-9]+)(?:_([a-z0-9]+(?:_[a-z0-9]+)*))?$/.exec(key.toLowerCase());
    const instance = values[key]?.trim();
    if (!match || !instance || seen.has(key.toLowerCase())) throw new Error(`Invalid or duplicate mapping: ${key}`);
    seen.add(key.toLowerCase());
    instances.push({ env: match[1]!, type: match[2]!, alias: match[3], instance });
  }
  if (!instances.length) throw new Error("Configure at least one ARCHERY_INSTANCE_<ENV>_<TYPE>");
  return {
    host: parseUrl(required("ARCHERY_HOST")),
    csrf: required("ARCHERY_CSRFTOKEN"),
    session: required("ARCHERY_SESSIONID"),
    proxy: values.ARCHERY_HTTP_PROXY ? parseUrl(values.ARCHERY_HTTP_PROXY, true).href : undefined,
    instances,
  };
}

export function configureProxy(proxy?: string) {
  if (!proxy) return;
  // The stdio process serves one Archery host. Never fall back to direct access on unsupported runtimes.
  if (!("setGlobalProxyFromEnv" in http) || typeof http.setGlobalProxyFromEnv !== "function") {
    throw new Error("ARCHERY_HTTP_PROXY requires Node 24.14+, 25.4+ or 26+");
  }
  http.setGlobalProxyFromEnv({ HTTP_PROXY: proxy, HTTPS_PROXY: proxy });
}

export function resolveInstance(config: Config, target: Target) {
  const match = config.instances.find(item => item.env === target.env.toLowerCase()
    && item.type === target.type.toLowerCase() && item.alias === target.alias?.toLowerCase());
  if (!match) throw new Error("No exact mapping. Call list_instance and specify the environment, type and alias.");
  return match;
}
