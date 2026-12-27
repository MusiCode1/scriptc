import { execFileSync } from "node:child_process";
import {
  readdirSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { createSyntaxCache } from "./syntax-cache-node.js";
import {
  createNodeFrontendServices,
  beginCompileServices,
  compileFrontendServices,
  endCompileServices,
} from "./services-node.js";

test("Node frontend services retain host resolver conditions, symlink settings, and hooks", () => {
  const directory = mkdtempSync(
    join(process.platform === "win32" ? tmpdir() : "/tmp", "scriptc-node-resolver-"),
  );
  try {
    const pkg = join(directory, "node_modules/conditions");
    const store = join(directory, "store");
    mkdirSync(pkg, { recursive: true });
    mkdirSync(store);
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({
        exports: {
          ".": { "scriptc-custom": "./custom.js", default: "./default.js" },
          "./addons": { "node-addons": "./addon.js", default: "./default.js" },
        },
      }),
    );
    for (const name of ["custom.js", "default.js", "addon.js"])
      writeFileSync(join(pkg, name), "throw new Error('must not execute');");
    writeFileSync(join(store, "index.js"), "throw new Error('must not execute');");
    symlinkSync(
      store,
      join(directory, "node_modules/linked"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const source = `
      import { createRequire, registerHooks } from 'node:module';
      import { pathToFileURL } from 'node:url';
      import { createNodeFrontendServices } from ${JSON.stringify(new URL("../../dist/frontend/services-node.js", import.meta.url).href)};
      import { resolveRequireRuntime, requireResolvePathsRuntime } from ${JSON.stringify(new URL("../../dist/frontend/runtime-resolve.js", import.meta.url).href)};
      const from = process.argv[1];
      const require = createRequire(from);
      const services = createNodeFrontendServices();
      const requests = ['conditions', 'conditions/addons', 'linked', 'absent', 'fs'];
      function answer(request) {
        try { return { ok: true, value: require.resolve(request) }; }
        catch (error) { return { ok: false, error: { name: error.name, code: error.code, message: error.message } }; }
      }
      try {
        const resolved = requests.map(request => resolveRequireRuntime(from, request, process.platform, undefined, services));
        const expected = requests.map(answer);
        const paths = requests.map(request => requireResolvePathsRuntime(from, request, process.platform, services));
        const expectedPaths = requests.map(request => require.resolve.paths(request));
        const nativeDefault = ['conditions', 'conditions/addons', 'linked'].map(request => resolveRequireRuntime(from, request, process.platform));
        const hook = registerHooks({ resolve(specifier, context, next) {
          return specifier === 'host-hook' ? { url: pathToFileURL(process.argv[2]).href, shortCircuit: true } : next(specifier, context);
        } });
        try {
          const hooked = resolveRequireRuntime(from, 'host-hook', process.platform, undefined, services);
          console.log(JSON.stringify({ resolved, expected, paths, expectedPaths, nativeDefault, hooked, expectedHook: answer('host-hook') }));
        } finally { hook.deregister(); }
      } finally { services.close(); }
    `;
    const output = execFileSync(
      process.execPath,
      [
        "--conditions=scriptc-custom",
        "--no-addons",
        "--preserve-symlinks",
        "--input-type=module",
        "--eval",
        source,
        join(directory, "main.cjs"),
        join(pkg, "custom.js"),
      ],
      { encoding: "utf8", timeout: 30_000 },
    );
    const result = JSON.parse(output);
    expect(result.resolved).toEqual(result.expected);
    expect(result.paths).toEqual(result.expectedPaths);
    expect(result.hooked).toEqual(result.expectedHook);
    expect(result.hooked).toEqual({ ok: true, value: join(pkg, "custom.js") });
    expect(result.resolved.slice(0, 3).map((item: { value: string }) => item.value)).toEqual([
      join(pkg, "custom.js"),
      join(pkg, "default.js"),
      join(directory, "node_modules/linked/index.js"),
    ]);
    expect(result.nativeDefault.every((item: { ok: boolean }) => item.ok)).toBe(true);
    expect(result.nativeDefault.map((item: { value: string }) => item.value)).toEqual([
      realpathSync(join(pkg, "default.js")),
      realpathSync(join(pkg, "addon.js")),
      realpathSync(join(store, "index.js")),
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// A build loads the program more than once (executable/prepare.ts reloads it
// for the island decision and again for each retry round). The frontends of
// one build share the services their predecessors leave idle, so every load
// after the first rebinds a warm checker instead of spawning a cold one; the
// last scope to end closes them.
test("no compile in progress has no shared services", () => {
  expect(compileFrontendServices()).toBeNull();
});

test("the frontends of one compile share one services object", () => {
  const services = beginCompileServices();
  try {
    expect(compileFrontendServices()).toBe(services);
    // The island reload and the retry rounds ask again: the same object.
    expect(compileFrontendServices()).toBe(services);
  } finally {
    endCompileServices(services);
  }
  expect(compileFrontendServices()).toBeNull();
});

test("the last scope to end closes the shared services", () => {
  const outer = beginCompileServices();
  const inner = beginCompileServices();
  expect(inner).toBe(outer);
  endCompileServices(inner);
  // One scope still holds them: they answer the next load.
  expect(compileFrontendServices()).toBe(outer);
  expect(outer.rewriteCjs("exports.value = 1;", "index.js")).toBeNull();
  endCompileServices(outer);
  expect(compileFrontendServices()).toBeNull();
  expect(() => outer.createProgramHost()).toThrow("closed");
});

test("a later compile opens its own services", () => {
  const first = beginCompileServices();
  endCompileServices(first);
  const second = beginCompileServices();
  try {
    expect(second).not.toBe(first);
  } finally {
    endCompileServices(second);
  }
});

test("ending more scopes than were opened does not revive a closed scope", () => {
  const services = beginCompileServices();
  endCompileServices(services);
  endCompileServices(services);
  expect(compileFrontendServices()).toBeNull();
  expect(() => services.parse("a.ts", "export const a = 1;", "ts")).toThrow("closed");
});

test("disk syntax entries respect the text and recover from a damaged package tree", () => {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-syntax-"));
  vi.stubEnv("SCRIPTC_CACHE_DIR", dir);
  vi.stubEnv("SCRIPTC_SYNTAX_CACHE", "1");
  const path = join(dir, "node_modules", "lib", "index.ts");
  const read = (text: string) => {
    const services = createNodeFrontendServices();
    try {
      return services.parse(path, text, "ts").text;
    } finally {
      services.close();
    }
  };
  try {
    const first = "export const n = 1;";
    expect(read(first)).toBe(first);
    const root = join(dir, "syntax-v2", "dependencies");
    const folder = join(root, readdirSync(root)[0]!);
    const entry = join(folder, readdirSync(folder)[0]!);
    expect(read(first)).toBe(first);
    writeFileSync(entry, "damaged".repeat(10));
    expect(read(first)).toBe(first);
    expect(read("export const n = 2;")).toBe("export const n = 2;");
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("disk syntax entries follow the parser bytes across installations", () => {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-parser-copy-"));
  vi.stubEnv("SCRIPTC_CACHE_DIR", dir);
  vi.stubEnv("SCRIPTC_SYNTAX_CACHE", "1");
  const services = createNodeFrontendServices();
  try {
    const path = join(dir, "lib.ts");
    const source = "export const message = 'hello';";
    const tree = services.parse(path, source, "ts");
    const first = join(dir, "first");
    const second = join(dir, "second");
    writeFileSync(first, "parser-a");
    writeFileSync(second, "parser-a");
    createSyntaxCache(() => first)!.write(path, source, tree, 0);
    const copied = createSyntaxCache(() => second)!;
    expect(copied.read(path, source)?.text).toBe(source);
    expect(copied.read(path, source + " ")).toBeUndefined();
    expect(copied.read(join(dir, "other.ts"), source)).toBeUndefined();
    writeFileSync(second, "parser-b");
    expect(createSyntaxCache(() => second)!.read(path, source)).toBeUndefined();
    expect(createSyntaxCache(() => first)!.read(path, source)?.text).toBe(source);
  } finally {
    services.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
