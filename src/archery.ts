import type { Config } from "./config.js";

const redisReads = new Set(("scan exists ttl pttl type get mget strlen hgetall hexists hget hmget hkeys hvals " +
  "smembers scard sdiff sunion sismember llen lrange lindex zrange zrangebyscore zscore zcard zcount zrank").split(" "));

export function readQuery(type: string, input: string) {
  const sql = input.trim().replace(/;$/, "").trimEnd();
  if (type === "redis") {
    if (/[;\r\n\0]/.test(sql) || !redisReads.has(sql.split(/\s/, 1)[0]!.toLowerCase())) {
      throw new Error("Expected a single supported Redis read command.");
    }
  } else if (type === "mysql") {
    // A conservative input filter. Database privileges must enforce read-only access.
    if (!/^(?:select|show|explain\s+select)\b/i.test(sql)
      || /;|\0|\/\*|--|#|@|\b(?:into|for\s+(?:update|share)|lock|load_file|get_lock|release_lock)\b/i.test(sql)) {
      throw new Error("Expected one MySQL SELECT, SHOW or EXPLAIN SELECT without comments, locks or INTO.");
    }
  } else {
    throw new Error("Supported query types: mysql, redis.");
  }
  return sql;
}

export function describeQuery(type: string, table: string) {
  if (type !== "mysql") throw new Error("describe_table requires MySQL.");
  if (!/^[\p{L}\p{N}_$]+$/u.test(table)) throw new Error("Expected an unqualified table name.");
  return "SHOW CREATE TABLE `" + table + "`";
}

export async function query(config: Config, instance: string, database: string, sql: string, limit: number, signal: AbortSignal) {
  let response: Response;
  let result;
  try {
    response = await fetch(new URL("query/", config.host), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      headers: {
        Cookie: `csrftoken=${config.csrf}; sessionid=${config.session}`,
        "X-CSRFToken": config.csrf,
        Referer: new URL("sqlquery/", config.host).href,
        Origin: config.host.origin,
        "X-Requested-With": "XMLHttpRequest",
      },
      body: new URLSearchParams({
        instance_name: instance, db_name: database, sql_content: sql,
        limit_num: String(limit), schema_name: "", tb_name: "",
      }),
    });
    if (response.ok) result = await response.json();
  } catch {
    throw new Error("Archery request failed, timed out or returned invalid JSON. Check network, proxy and session.");
  }
  if (!response.ok) throw new Error(`Archery HTTP ${response.status}. Check host, session, CSRF and permissions.`);
  if (result?.status !== 0 || !Array.isArray(result.data?.column_list) || !Array.isArray(result.data?.rows) || result.data.error) {
    throw new Error("Archery rejected the query or returned an unexpected result. Check SQL and permissions.");
  }
  const { column_list, rows } = result.data;
  return { columns: column_list, rows: rows.slice(0, limit), truncated: rows.length > limit };
}
