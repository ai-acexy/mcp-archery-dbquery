import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readConfig } from "../dist/config.js";
import { readQuery } from "../dist/archery.js";

const base = {
  ARCHERY_HOST: "http://127.0.0.1:1/platform",
  ARCHERY_CSRFTOKEN: "fake-csrf",
  ARCHERY_SESSIONID: "fake-session",
  ARCHERY_INSTANCE_PROD_MYSQL: "mysql-main",
  ARCHERY_INSTANCE_TEST_MYSQL_ORDER_DB: "mysql-orders",
  ARCHERY_INSTANCE_TEST_REDIS: "redis-test",
};
const target = { env: "PROD", type: "MySQL", database: "orders" };

async function connect(t, env) {
  const client = new Client({ name: "local-test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env }));
  t.after(() => client.close());
  return client;
}

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

test("configuration rejects invalid inputs without exposing values", () => {
  for (const patch of [
    { ARCHERY_HOST: "file:///invalid" }, { ARCHERY_VERSION: "modern" },
    { ARCHERY_SESSIONID: "" }, { ARCHERY_CSRFTOKEN: "bad;cookie" },
    { ARCHERY_INSTANCE_prod_mysql: "duplicate" }, { ARCHERY_INSTANCE_DEV: "missing-type" },
    { ARCHERY_INSTANCE_PROD_MYSQL: ".orders" }, { ARCHERY_INSTANCE_PROD_MYSQL: "main." },
    { ARCHERY_HTTP_PROXY: "socks://fake-session@example.invalid" },
  ]) assert.throws(() => readConfig({ ...base, ...patch }), e => !e.message.includes("fake-session"));
  assert.throws(() => readConfig(Object.fromEntries(Object.entries(base).filter(([k]) => !k.startsWith("ARCHERY_INSTANCE_")))));
});

test("read filters", () => {
  for (const sql of ["UPDATE t SET a=1", "SELECT 1; DROP TABLE t", "SELECT 1 INTO OUTFILE 'a'", "SELECT /* x */ 1", "EXPLAIN DELETE FROM t", "SELECT a FROM t FOR UPDATE"]) {
    assert.throws(() => readQuery("mysql", sql));
  }
  assert.equal(readQuery("mysql", "SHOW TABLES;"), "SHOW TABLES");
  assert.equal(readQuery("redis", "GET key"), "GET key");
  assert.throws(() => readQuery("redis", "GETDEL key"));
  assert.throws(() => readQuery("redis", "GET k\nSET a b"));
  assert.throws(() => readQuery("unknown", "SELECT 1"));
});

test("stdio discovery, mapping, form serialization, DDL, limits and errors", async t => {
  const requests = [];
  let status = 200;
  let body = JSON.stringify({ status: 0, data: { column_list: ["id"], rows: [[1], [2]] } });
  const url = await listen(t, http.createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    requests.push({ req, form: Object.fromEntries(new URLSearchParams(data)) });
    res.writeHead(status, { Location: "/login/" });
    res.end(body);
  }));
  const client = await connect(t, { ...base, ARCHERY_HOST: url + "/platform" });
  const call = (name, args) => client.callTool({ name, arguments: args });
  const run = args => call("execute_sql", { ...target, sql: "SELECT 1", ...args });
  assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ["describe_table", "execute_sql", "list_instance"]);
  const list = JSON.parse((await call("list_instance", {})).content[0].text);
  assert.equal(list.length, 3);
  assert.ok(list.some(item => item.alias === "order_db"));
  for (const args of [{ database: "" }, { env: "test" }, { env: "dev" }, { alias: "wrong" }, { instance: "mysql-main" }, { limit: 0 }, { limit: 1001 }, { sql: "DELETE FROM orders" }]) {
    assert.equal((await run(args)).isError, true);
  }
  assert.equal((await call("describe_table", { ...target, table: "x`y" })).isError, true);
  assert.equal(requests.length, 0);
  const result = await run({ limit: 1 });
  assert.deepEqual(JSON.parse(result.content[0].text), { columns: ["id"], rows: [[1]], truncated: true });
  const { req, form } = requests[0];
  assert.equal(req.url, "/platform/query/");
  assert.equal(req.method, "POST");
  assert.equal(req.headers.cookie, "csrftoken=fake-csrf; sessionid=fake-session");
  assert.equal(req.headers["x-csrftoken"], "fake-csrf");
  assert.equal(req.headers.referer, url + "/platform/sqlquery/");
  assert.deepEqual(form, { instance_name: "mysql-main", db_name: "orders", sql_content: "SELECT 1", limit_num: "1", schema_name: "", tb_name: "" });
  await run({ env: "test", alias: "ORDER_DB" });
  assert.equal(requests[1].form.instance_name, "mysql-orders");
  assert.equal(requests[1].form.limit_num, "100");
  await call("describe_table", { ...target, table: "订单" });
  assert.equal(requests[2].form.sql_content, "SHOW CREATE TABLE `订单`");
  for ([status, body] of [[302, ""], [403, ""], [200, "<html>login"], [200, '{"status":1,"msg":"fake-session"}']]) {
    const error = await run({});
    assert.equal(error.isError, true);
    assert.doesNotMatch(error.content[0].text, /fake-session/);
  }
  assert.equal(requests.length, 7);
  for (const [code, payload, expected] of [
    [200, { status: 1, msg: "你所在组未关联该实例" }, /HTTP 200, status=1: 你所在组未关联该实例/],
    [200, { status: 0, msg: "ok", data: { error: "Unknown database" } }, /status=0: Unknown database/],
    [403, { status: 2, msg: "Forbidden" }, /HTTP 403, status=2: Forbidden/],
    [200, { status: "0" }, /expected numeric status/],
    [200, { status: 0, data: {} }, /data\.column_list/],
    [200, { status: 0, data: { column_list: [] } }, /data\.rows/],
    [200, { status: 1, msg: "Denied fake-session fake-csrf SHOW DATABASES https://proxy.invalid/ Cookie: other-secret\ntrace-line" }, /Denied \[REDACTED\]/],
    [200, { status: 1, msg: "x".repeat(500) }, /x{300}…$/],
  ]) {
    status = code;
    body = JSON.stringify(payload);
    const error = await run({ database: "information_schema", sql: "SHOW DATABASES" });
    assert.equal(error.isError, true);
    const message = error.content[0].text;
    assert.match(message, expected);
    assert.doesNotMatch(message, /fake-session|fake-csrf|SHOW DATABASES|proxy\.invalid|other-secret|trace-line|x{301}/);
  }
});

test("database defaults, overrides and legacy mappings over stdio", async t => {
  const requests = [];
  const url = await listen(t, http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(Object.fromEntries(new URLSearchParams(body)));
    res.end('{"status":0,"data":{"column_list":[],"rows":[]}}');
  }));
  const client = await connect(t, {
    ...base, ARCHERY_HOST: url,
    ARCHERY_INSTANCE_PROD_MYSQL: "xxx.mysqldb",
    ARCHERY_INSTANCE_TEST_MYSQL_ORDER_DB: "test.cluster.Orders",
    ARCHERY_INSTANCE_TEST_REDIS: "redis-test.0",
    ARCHERY_INSTANCE_DEV_MYSQL: "legacy",
  });
  const call = (name, args) => client.callTool({ name, arguments: args });
  const list = JSON.parse((await call("list_instance", {})).content[0].text);
  assert.deepEqual(list.find(item => item.env === "prod"), {
    env: "prod", type: "mysql", instance: "xxx", default_database: "mysqldb",
  });
  const prod = { env: "prod", type: "mysql" };
  const sql = "SELECT TABLE_SCHEMA, COUNT(*) FROM information_schema.TABLES GROUP BY TABLE_SCHEMA WITH ROLLUP";
  const missing = await call("execute_sql", { ...prod, env: "dev", sql });
  assert.match(missing.content[0].text, /no default database/);
  assert.equal((await call("execute_sql", { ...prod, database: "", sql })).isError, true);
  assert.equal(requests.length, 0);
  await call("execute_sql", { ...prod, sql });
  assert.equal(requests[0].sql_content, sql);
  await call("execute_sql", { ...prod, database: "other", sql: "SHOW TABLES" });
  await call("describe_table", { ...prod, table: "users" });
  await call("describe_table", { ...prod, table: "users", database: "other" });
  await call("execute_sql", { env: "test", type: "mysql", alias: "order_db", sql });
  await call("execute_sql", { env: "test", type: "redis", sql: "GET key" });
  assert.deepEqual(requests.map(r => [r.instance_name, r.db_name]), [
    ["xxx", "mysqldb"], ["xxx", "other"], ["xxx", "mysqldb"], ["xxx", "other"],
    ["test.cluster", "Orders"], ["redis-test", "0"],
  ]);
});

test("HTTP proxy receives HTTP requests and HTTPS CONNECT", { skip: !http.setGlobalProxyFromEnv }, async t => {
  const paths = [];
  const proxy = http.createServer((req, res) => {
    paths.push(req.url);
    res.end('{"status":0,"data":{"column_list":[],"rows":[]}}');
  });
  proxy.on("connect", (req, socket) => {
    paths.push(req.url);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  const address = await listen(t, proxy);
  for (const scheme of ["http", "https"]) {
    const client = await connect(t, { ...base, ARCHERY_HTTP_PROXY: address, ARCHERY_HOST: scheme + "://db.invalid" });
    const result = await client.callTool({ name: "execute_sql", arguments: { ...target, sql: "SELECT 1" } });
    assert.equal(Boolean(result.isError), scheme === "https");
  }
  assert.deepEqual(paths, ["http://db.invalid/query/", "db.invalid:443"]);
});
