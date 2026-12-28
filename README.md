# mcp-archery-dbquery

A TypeScript MCP server for querying configured Archery instances over stdio. It reuses an existing browser session and sends requests to the legacy `/query/` endpoint.

## Run from GitHub with npx

Use Node.js 22.12 or later. For HTTP proxy support, use Node.js 24.14+ on the 24.x line, 25.4+ on the 25.x line, or 26+.

Install Git and make sure your MCP client can find `npx` on its PATH. The first launch needs access to GitHub and the npm registry. npm fetches the repository and runs its [prepare script](https://docs.npmjs.com/cli/v12/using-npm/scripts/#prepare-and-prepublish) to compile TypeScript. No npm publication or manual build is required.

### Optional pre-install

On macOS or Linux with npm 12, run this once before starting Codex to populate the npx cache and print the executable path. It does not start the MCP server or require Archery credentials.

```sh
npx -y --allow-git=root \
  --allow-scripts=github:ai-acexy/mcp-archery-dbquery \
  --package=github:ai-acexy/mcp-archery-dbquery \
  -c 'command -v mcp-archery-dbquery'
```

### Codex CLI quick install

With npm 12, set `ARCHERY_CSRFTOKEN` and `ARCHERY_SESSIONID` in your shell first. Replace the host and instance names below. The [Codex CLI](https://developers.openai.com/codex/mcp/) saves the expanded values in its configuration, so keep that file private.

```sh
codex mcp add archery-dbquery \
  --env ARCHERY_HOST=https://archery.example.com \
  --env "ARCHERY_CSRFTOKEN=${ARCHERY_CSRFTOKEN:?Set ARCHERY_CSRFTOKEN first}" \
  --env "ARCHERY_SESSIONID=${ARCHERY_SESSIONID:?Set ARCHERY_SESSIONID first}" \
  --env ARCHERY_INSTANCE_PROD_MYSQL=prod-mysql.mysqldb \
  --env ARCHERY_INSTANCE_TEST_MYSQL=test-mysql.mysqldb \
  -- npx -y --allow-git=root \
  --allow-scripts=github:ai-acexy/mcp-archery-dbquery \
  github:ai-acexy/mcp-archery-dbquery
```

For a proxy, add `--env ARCHERY_HTTP_PROXY=http://127.0.0.1:7890` before `-- npx`. Run `codex mcp list` to check registration. Start a new Codex session and ask it to call `list_instance` to verify startup without querying Archery.

### Codex project configuration

To enable the server only in a trusted project, skip the user-wide CLI registration above and add the following to `.codex/config.toml` in the project root. Replace the placeholders locally and keep credentials out of version control.

```toml
[mcp_servers.archery-dbquery]
command = "npx"
args = [
  "-y",
  "--allow-git=root",
  "--allow-scripts=github:ai-acexy/mcp-archery-dbquery",
  "github:ai-acexy/mcp-archery-dbquery"
]

[mcp_servers.archery-dbquery.env]
ARCHERY_HOST = "https://archery.example.com"
ARCHERY_CSRFTOKEN = "YOUR_CSRFTOKEN"
ARCHERY_SESSIONID = "YOUR_SESSIONID"
ARCHERY_INSTANCE_PROD_MYSQL = "prod-mysql.mysqldb"
ARCHERY_INSTANCE_TEST_MYSQL = "test-mysql.mysqldb"
```

### Other MCP clients

Use this configuration with npm 12. Replace the placeholders with your deployment values. Keep session credentials in a private client configuration or secret store.

```json
{
  "mcpServers": {
    "archery-dbquery": {
      "command": "npx",
      "args": [
        "-y",
        "--allow-git=root",
        "--allow-scripts=github:ai-acexy/mcp-archery-dbquery",
        "github:ai-acexy/mcp-archery-dbquery"
      ],
      "env": {
        "ARCHERY_HOST": "https://archery.example.com",
        "ARCHERY_CSRFTOKEN": "YOUR_CSRFTOKEN",
        "ARCHERY_SESSIONID": "YOUR_SESSIONID",
        "ARCHERY_VERSION": "legacy",
        "ARCHERY_INSTANCE_PROD_MYSQL": "prod-mysql.mysqldb",
        "ARCHERY_INSTANCE_TEST_MYSQL": "test-mysql.mysqldb",
        "ARCHERY_INSTANCE_TEST_MYSQL_ORDER": "test-orders.orders",
        "ARCHERY_INSTANCE_TEST_REDIS": "test-redis.0"
      }
    }
  }
}
```

[npm 12 restricts Git dependencies](https://docs.npmjs.com/cli/v12/using-npm/config/#allow-git). The two flags allow the direct Git dependency and its build script for this invocation. On older npm versions that do not recognize these flags, use `["-y", "github:ai-acexy/mcp-archery-dbquery"]` with lifecycle scripts enabled. Private repositories also require Git access for the user running the MCP client.

### Pin a version

The example follows the default branch. For deployments with database credentials, pin a reviewed commit. Append `#<full-commit-sha>` to **both** GitHub references in the npm 12 example. To select an existing release tag instead, append the tag (for example, `#v0.1.0`) only to the final argument. Leave the script permission scoped to the repository or pin it to the tag's commit SHA.

### Run a local checkout

Run `npm ci` in the repository root with development dependencies and lifecycle scripts enabled. It builds `dist/index.js` automatically. Keep the same `env` block and replace the launch settings with:

```json
{
  "command": "node",
  "args": ["/absolute/path/to/mcp-archery-dbquery/dist/index.js"]
}
```

## Configuration

- Set `ARCHERY_HOST` to the site root, including any deployment prefix. Use HTTPS. Supply the raw `csrftoken` and `sessionid` cookie values from the same session. Refresh both and restart the server when the session expires.
- `ARCHERY_VERSION` defaults to `legacy`, the only supported interface.
- To use a trusted HTTP proxy for both HTTP and HTTPS destinations, add `"ARCHERY_HTTP_PROXY": "http://127.0.0.1:7890"` to the client environment. Omit it to keep Node's default networking behavior.
- Define at least one `ARCHERY_INSTANCE_<ENV>_<TYPE>[_<ALIAS>]` mapping. Use ASCII letters or digits for environment and type. Aliases may also contain underscores between segments. Use `instance.database` as the value, e.g. `xxx.mysqldb` or `redis-test.0`. The last dot separates the two names. If an existing instance name contains dots, append its default database before upgrading, e.g. `db.cluster.orders` for instance `db.cluster`. Use separate server entries for different sites or sessions.

## Tools

| Tool | Arguments | Result |
| --- | --- | --- |
| `list_instance` | None | Local mappings with instance and optional `default_database`. No network request. |
| `describe_table` | `env`, `type`, `table`, optional `alias` and `database` | MySQL table DDL from SHOW CREATE TABLE. Use a simple, unqualified table name. |
| `execute_sql` | `env`, `type`, `sql`, optional `alias`, `database` and `limit` | Columns and rows. The default limit is 100, with a maximum of 1000. |

Mapping keys are case-insensitive. Omitting the alias selects only the unaliased mapping. Both query tools use the mapped default database unless you pass a nonempty `database` for that call. Legacy mappings without a dot still require an explicit database. For MySQL metadata queries such as `SELECT COUNT(*) FROM information_schema.TABLES`, you can keep the configured default database.

This `execute_sql` call uses database `orders` on instance `test-orders`:

```json
{
  "env": "test",
  "type": "mysql",
  "alias": "order",
  "sql": "SELECT id FROM orders ORDER BY id DESC LIMIT 10"
}
```

MySQL supports a single SELECT, SHOW or EXPLAIN SELECT. The conservative filter can reject comments and some string literals. Redis supports selected read commands such as GET, TTL and HGET. Pass the Redis database number as a string, such as `"0"`. Other database types cannot be queried.

Query results contain `columns`, `rows` and `truncated`. The flag only indicates local row trimming. Archery can independently limit results. Requests time out after 30 seconds and redirects are rejected.

Use a least-privileged read-only account. Input filtering cannot enforce database permissions or prevent all function side effects. The database argument selects a default database and does not restrict cross-database references. Only expose data your MCP client is allowed to receive.

## Development

Run `npm test` to compile and exercise the server against local mock services.
