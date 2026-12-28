const assert = require("node:assert/strict");
const test = require("node:test");
const ts = require("typescript");
const fs = require("node:fs");
const Module = require("node:module");
const { graphql, parse, subscribe } = require("graphql");
const { makeExecutableSchema } = require("@graphql-tools/schema");

test("GraphQL checks identity and omits private account fields", async () => {
  const load = Module._load;
  const loadTypeScript = require.extensions[".ts"];
  const originalFetch = global.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.SUPABASE_ANON_KEY = "fixture";
  global.fetch = async (url, options) => {
    assert.equal(String(url), "http://127.0.0.1:54321/auth/v1/user");
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer local-session");
    return Response.json({ id: "alice" });
  };
  Module._load = function (name, ...args) {
    if (name === "../utils/db") {
      return { __esModule: true, default: {
        user: { findUnique: async () => ({ id: "alice" }) },
        post: { findMany: async () => [] }
      } };
    }
    return load.call(this, name, ...args);
  };
  require.extensions[".ts"] = (module, path) => {
    const source = fs.readFileSync(path, "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    });
    module._compile(outputText, path);
  };

  try {
    const schema = makeExecutableSchema({
      typeDefs: require("./graphql/schema/index.ts").typeDefs,
      resolvers: require("./graphql/resolvers/index.ts").resolvers,
    });
    const contextValue = { authToken: "Bearer local-session" };
    const execute = (source, auth) => graphql({ schema, source, contextValue: auth });
    assert.match((await execute("{ users { email } }")).errors[0].message, /Cannot query field/);
    assert.equal((await execute('mutation { createPost(authorId:"alice") { id } }')).errors[0].extensions.code, "UNAUTHENTICATED");
    assert.equal((await execute('{ me(userId:"bob") { id } }', contextValue)).errors[0].extensions.code, "FORBIDDEN");
    assert.deepEqual((await execute('{ me(userId:"alice") { posts { id } } }', contextValue)).data.me.posts, []);
    const events = await subscribe({ schema, document: parse('subscription { commentAdded(postId:"fixture") { id } }') });
    assert.equal(events.errors[0].extensions.code, "UNAUTHENTICATED");
  } finally {
    Module._load = load;
    if (loadTypeScript) require.extensions[".ts"] = loadTypeScript;
    else delete require.extensions[".ts"];
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = originalKey;
  }
});
