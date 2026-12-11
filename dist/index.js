import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
const DEPS_FILE_NAME = "client.deps.json";
const CLIENT_FILE_NAME = /^client\.[A-Za-z0-9][\w.-]*\.js$/;
const CLIENT_NODE_PREFIX = "client.node.";
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Z.-]+))?(?:\+[0-9A-Z.-]+)?$/i;
function moduleId(lib, major) {
	return `${lib}@${major}`;
}
function isClientBundleFileName(file) {
	return CLIENT_FILE_NAME.test(file) && !file.startsWith(CLIENT_NODE_PREFIX);
}
function parseVersion(version) {
	const match = VERSION_PATTERN.exec(version);
	if (match === null) return void 0;
	const pre = match[4];
	return {
		main: [
			Number(match[1]),
			Number(match[2]),
			Number(match[3])
		],
		pre: pre === void 0 ? [] : pre.split(".")
	};
}
function comparePrerelease(left, right) {
	if (left.length === 0 || right.length === 0) return right.length - left.length;
	for (let index = 0; index < Math.min(left.length, right.length); index++) {
		const a = left[index];
		const b = right[index];
		if (a === b) continue;
		const numeric = /^\d+$/u;
		if (numeric.test(a) && numeric.test(b)) return Number(a) - Number(b);
		return a < b ? -1 : 1;
	}
	return left.length - right.length;
}
function compareVersions(left, right) {
	const a = parseVersion(left);
	const b = parseVersion(right);
	if (a === void 0 || b === void 0) return left < right ? -1 : left > right ? 1 : 0;
	for (let index = 0; index < 3; index++) {
		const delta = a.main[index] - b.main[index];
		if (delta !== 0) return delta;
	}
	return comparePrerelease(a.pre, b.pre);
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readDepRecord(subject, lib, value) {
	if (!isRecord(value)) throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}] must be an object`);
	const { version, major, minor, file } = value;
	if (typeof version !== "string" || version === "") throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].version must be a non-empty string`);
	if (typeof major !== "number" || !Number.isInteger(major) || major < 0) throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].major must be a non-negative integer`);
	if (typeof minor !== "number" || !Number.isInteger(minor) || minor < 0) throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].minor must be a non-negative integer`);
	if (typeof file !== "string" || !isClientBundleFileName(file)) throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].file must be a client.<name>.js sibling of client.js`);
	return {
		version,
		major,
		minor,
		file
	};
}
function parseDepsManifest(subject, value) {
	if (!isRecord(value)) throw new Error(`dsh-client-hoist: ${subject} must be a JSON object`);
	if (value.format !== 1) throw new Error(`dsh-client-hoist: ${subject} format must be 1`);
	if (!isRecord(value.deps)) throw new Error(`dsh-client-hoist: ${subject} deps must be an object`);
	const deps = {};
	for (const [lib, record] of Object.entries(value.deps)) deps[lib] = readDepRecord(subject, lib, record);
	return {
		format: 1,
		deps
	};
}
function buildHoistModel(rows) {
	const groups = /* @__PURE__ */ new Map();
	const ownerMap = {};
	const highestMajor = /* @__PURE__ */ new Map();
	for (const row of rows) {
		const owned = {};
		for (const [lib, dep] of Object.entries(row.deps.deps)) {
			const id = moduleId(lib, dep.major);
			owned[lib] = id;
			const current = groups.get(id);
			if (current === void 0 || compareVersions(dep.version, current.version) > 0) groups.set(id, {
				id,
				lib,
				major: dep.major,
				version: dep.version,
				owner: row.id,
				rev: row.rev,
				file: dep.file
			});
			const major = highestMajor.get(lib);
			if (major === void 0 || dep.major > major) highestMajor.set(lib, dep.major);
		}
		if (Object.keys(owned).length > 0) ownerMap[row.id] = owned;
	}
	const defaults = {};
	for (const [lib, major] of highestMajor) defaults[lib] = moduleId(lib, major);
	return {
		groups: [...groups.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
		ownerMap,
		defaults
	};
}
//#endregion
//#region src/utils/host.ts
const manifests = /* @__PURE__ */ new Map();
function readManifest(pkgName, path) {
	let stats;
	try {
		stats = statSync(path);
	} catch (error) {
		if (error.code === "ENOENT") return void 0;
		throw error;
	}
	const cached = manifests.get(path);
	if (cached !== void 0 && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) return cached.manifest;
	let raw;
	try {
		raw = JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		throw new Error(`dsh-client-hoist: ${pkgName} ${path} is not readable JSON`, { cause: error });
	}
	const manifest = parseDepsManifest(`${pkgName} ${DEPS_FILE_NAME}`, raw);
	manifests.set(path, {
		mtimeMs: stats.mtimeMs,
		size: stats.size,
		manifest
	});
	return manifest;
}
function collectClientDeps(registry) {
	const rows = [];
	for (const entry of registry.graph().entries) {
		const clientPath = registry.clientPath(entry.id);
		if (clientPath === void 0) continue;
		const manifest = readManifest(entry.id, join(dirname(clientPath), DEPS_FILE_NAME));
		if (manifest === void 0) continue;
		rows.push({
			id: entry.id,
			rev: entry.rev,
			deps: manifest
		});
	}
	return rows;
}
//#endregion
//#region src/config/constants.ts
const HOIST_DATA_GLOBAL = "__DSH_CLIENT_HOIST__";
//#endregion
//#region src/utils/inject.ts
const PATCHER_SCRIPT = [
	"(function () {",
	`  var data = globalThis.${HOIST_DATA_GLOBAL}`,
	"  if (!data) return",
	"  function install(modules) {",
	"    if (!modules || typeof modules.makeRequire !== \"function\") return",
	"    if (modules.makeRequire.__dshClientHoist === true) return",
	"    var original = modules.makeRequire.bind(modules)",
	"    var wrap = function (ownerId, edges, onEdgesChanged) {",
	"      var base = original(ownerId, edges, onEdgesChanged)",
	"      var owned = data.ownerMap[ownerId]",
	"      var require = function (spec) {",
	"        var id = owned && Object.prototype.hasOwnProperty.call(owned, spec) ? owned[spec] : data.defaults[spec]",
	"        return base(id === undefined ? spec : id)",
	"      }",
	"      require.async = base.async",
	"      require.asset = base.asset",
	"      return require",
	"    }",
	"    wrap.__dshClientHoist = true",
	"    modules.makeRequire = wrap",
	"  }",
	`  globalThis.__DSH_CLIENT_HOIST_INSTALL__ = install`,
	"  function attach(facade) {",
	"    if (!facade || typeof facade.create !== \"function\" || facade.__dshClientHoist === true) return",
	"    var create = facade.create",
	"    facade.create = function (options) {",
	"      var modules = create.call(this, options)",
	"      install(modules)",
	"      return modules",
	"    }",
	"    facade.__dshClientHoist = true",
	"  }",
	"  var facade = globalThis.__ModuleLoader__",
	"  if (facade) { attach(facade); return }",
	"  var pending = {",
	"    mode: \"queue\",",
	"    pendingQueue: [],",
	"    load: function (registration) { pending.pendingQueue.push(registration) },",
	"    create: function () { throw new Error(\"dsh-client-hoist: the module system was created before the shell facade was installed\") }",
	"  }",
	"  Object.defineProperty(globalThis, \"__ModuleLoader__\", {",
	"    configurable: true,",
	"    get: function () { return pending },",
	"    set: function (next) {",
	"      var queued = pending.pendingQueue.splice(0)",
	"      Object.defineProperty(globalThis, \"__ModuleLoader__\", { configurable: true, writable: true, value: next })",
	"      for (var index = 0; index < queued.length; index++) next.load(queued[index])",
	"      attach(next)",
	"    }",
	"  })",
	"})()"
].join("\n");
function groupUrl(group) {
	return `plugins/${group.owner}/${group.file}?rev=${group.rev}`;
}
function hoistInjections(model) {
	if (model.groups.length === 0) return [];
	const rows = model.groups.map((group) => ({
		kind: "script-preload",
		src: groupUrl(group)
	}));
	rows.push({
		kind: "global",
		name: HOIST_DATA_GLOBAL,
		value: {
			ownerMap: model.ownerMap,
			defaults: model.defaults
		}
	});
	rows.push({
		kind: "script",
		placement: "head",
		text: PATCHER_SCRIPT
	});
	for (const group of model.groups) rows.push({
		kind: "script-src",
		placement: "head",
		src: groupUrl(group)
	});
	return rows;
}
//#endregion
//#region src/index.ts
const name = "dsh-client-hoist";
function apply(ctx) {
	ctx.inject(["clientModules"], (ctx) => {
		ctx.on("webserver/index-inject", (table) => {
			table.push(...hoistInjections(buildHoistModel(collectClientDeps(ctx.clientModules))));
		});
	});
}
//#endregion
export { apply, name };
