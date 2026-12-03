import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";
import { Rolldown } from "tsdown";
//#region src/config/constants.ts
const PLATFORM_SPECIFIERS = [
	"react",
	"react/jsx-runtime",
	"react-dom",
	"react-dom/client"
];
const PLATFORM_MODULES = [
	...PLATFORM_SPECIFIERS,
	/^react\//u,
	/^react-dom\//u,
	/^@deepseek-ai\//u
];
function isPlatformModule(specifier) {
	return PLATFORM_SPECIFIERS.includes(specifier) || specifier.startsWith("@deepseek-ai/");
}
//#endregion
//#region src/utils/build.ts
const SHARED_BUNDLE_FOOTER = "return module.exports;}});";
const DEPS_FILE = "client.deps.json";
function sharedBundleBanner(id) {
	return `window.__ModuleLoader__.load({id:${JSON.stringify(id)},factory:(require)=>{var module={exports:{}};var exports=module.exports;`;
}
function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readPackageJson(root) {
	let raw;
	try {
		raw = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	} catch (error) {
		throw new Error(`dsh-client-hoist: cannot read package.json under ${root}`, { cause: error });
	}
	if (!isRecord(raw)) throw new Error(`dsh-client-hoist: package.json under ${root} is not an object`);
	return raw;
}
const SHARE_ENTRY = /^(?:@[^/\\\s]+\/)?[^/\\\s]+(?:\/[^/\\\s]+)*$/u;
/** `echarts/core` resolves to the `echarts` package; a bare name resolves to itself. */
function packageNameOf(specifier) {
	const segments = specifier.split("/");
	return specifier.startsWith("@") ? segments.slice(0, 2).join("/") : segments[0];
}
function assertShareEntry(subject, entry) {
	const segments = entry.split("/");
	if (!SHARE_ENTRY.test(entry) || entry.startsWith("@") && segments.length < 2 || segments.includes(".") || segments.includes("..")) throw new Error(`dsh-client-hoist: ${subject} dsh.client.share entry ${JSON.stringify(entry)} is not a package name or subpath`);
	if (isPlatformModule(packageNameOf(entry))) throw new Error(`dsh-client-hoist: ${subject} dsh.client.share must not list platform module ${JSON.stringify(entry)}; the base template already externalizes React and @deepseek-ai/*`);
}
function readSharedLibraries(pkg, subject) {
	const share = isRecord(pkg.dsh) && isRecord(pkg.dsh.client) ? pkg.dsh.client.share : void 0;
	if (share === void 0) return [];
	if (!Array.isArray(share) || share.some((item) => typeof item !== "string" || item === "")) throw new Error(`dsh-client-hoist: ${subject} dsh.client.share must be a non-empty string array`);
	const libraries = [];
	for (const lib of share) {
		assertShareEntry(subject, lib);
		if (!libraries.includes(lib)) libraries.push(lib);
	}
	return libraries;
}
function clientExportDirectory(pkg) {
	const exportsField = pkg.exports;
	if (!isRecord(exportsField)) return void 0;
	const client = exportsField["./client"];
	if (typeof client !== "string") return void 0;
	const directory = dirname(client.replace(/^\.\//u, "")).replaceAll("\\", "/");
	return directory === "." ? "" : directory;
}
function relativeOutDir(root, outDir) {
	return relative(root, outDir).replaceAll("\\", "/");
}
function publishEntryPath(dir) {
	return dir === "" ? DEPS_FILE : `${dir}/${DEPS_FILE}`;
}
function normalizeDirectoryPattern(pattern) {
	return pattern.replace(/^\.\//u, "").replace(/\/+$/u, "").replace(/\/\*\*$/u, "").replace(/\/\*$/u, "");
}
function filesCoverOutput(files, dir) {
	const target = dir === "" ? "" : dir;
	return files.some((entry) => {
		const normalized = normalizeDirectoryPattern(entry);
		if (normalized === "." || normalized === "") return true;
		if (target === "") return normalized === "";
		return normalized === target || normalized === `${target}/**` || normalized.startsWith(`${target}/`);
	});
}
function isManifestOf(path, lib) {
	try {
		return JSON.parse(readFileSync(path, "utf8")).name === lib;
	} catch {
		return false;
	}
}
function resolveInstalledPackage(root, lib) {
	const req = createRequire(join(root, "package.json"));
	try {
		const manifestPath = req.resolve(`${lib}/package.json`);
		if (isManifestOf(manifestPath, lib)) return {
			version: readVersion(manifestPath, lib),
			path: manifestPath
		};
	} catch {}
	let entry;
	try {
		entry = req.resolve(lib);
	} catch {
		entry = void 0;
	}
	if (entry !== void 0) {
		let current = dirname(entry);
		for (let depth = 0; depth < 8; depth++) {
			const candidate = join(current, "package.json");
			if (isManifestOf(candidate, lib)) return {
				version: readVersion(candidate, lib),
				path: candidate
			};
			const parent = dirname(current);
			if (parent === current) break;
			current = parent;
		}
	}
	throw new Error(`dsh-client-hoist: cannot resolve installed package ${JSON.stringify(lib)} from ${root}; add it to dependencies first`);
}
function readVersion(path, lib) {
	const manifest = JSON.parse(readFileSync(path, "utf8"));
	if (typeof manifest.version !== "string" || manifest.version === "") throw new Error(`dsh-client-hoist: ${lib} ${path} has no version`);
	return manifest.version;
}
//#endregion
//#region src/utils/registry.ts
const CLIENT_BUNDLE_PREFIX = "client.";
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Z.-]+))?(?:\+[0-9A-Z.-]+)?$/i;
function clientFilePath(lib, version, hash) {
	return `${CLIENT_BUNDLE_PREFIX}${libFileSlug(lib)}.${version.replace(/\+.*$/u, "")}.${hash}.js`;
}
function libFileSlug(lib) {
	return lib.replace(/^@/u, "").replace(/[^\w.-]/gu, "-");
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
function versionParts(version) {
	const parsed = parseVersion(version);
	if (parsed === void 0) return void 0;
	return {
		major: parsed.main[0],
		minor: parsed.main[1]
	};
}
//#endregion
//#region src/utils/tsdown.ts
function sharedPatterns(share) {
	const packages = [...new Set(share.map(packageNameOf))];
	return [...PLATFORM_MODULES, ...packages.flatMap((pkg) => [pkg, new RegExp(`^${escapeRegExp(pkg)}/`)])];
}
function matchesShared(id, share) {
	return isPlatformModule(id) || share.some((lib) => packageNameOf(id) === packageNameOf(lib));
}
function mergeExternal(external, share) {
	if (typeof external === "function") return (id, importer, isResolved) => matchesShared(id, share) ? true : external(id, importer, isResolved);
	if (external === void 0) return sharedPatterns(share);
	if (Array.isArray(external)) return [...external, ...sharedPatterns(share)];
	return [external, ...sharedPatterns(share)];
}
function addExternal(config, share) {
	if (config.external !== void 0) {
		if (!Array.isArray(config.external)) throw new Error("dsh-client-hoist: dsh.client.build external must be an array; move a function or single pattern to deps.neverBundle");
		config.external = mergeExternal(config.external, share);
		return;
	}
	config.deps = {
		...config.deps,
		neverBundle: mergeExternal(config.deps?.neverBundle, share)
	};
}
async function bundleSharedLibrary(root, lib, id) {
	const build = await Rolldown.rolldown({
		cwd: root,
		input: lib,
		platform: "browser",
		external: (specifier) => isPlatformModule(specifier),
		transform: { define: { "process.env.NODE_ENV": JSON.stringify("production") } }
	});
	try {
		const { output } = await build.generate({
			format: "cjs",
			exports: "auto",
			postBanner: sharedBundleBanner(id),
			postFooter: SHARED_BUNDLE_FOOTER
		});
		const chunk = output.find((item) => item.type === "chunk");
		if (chunk === void 0) throw new Error(`dsh-client-hoist: bundling ${lib} produced no code chunk`);
		return chunk.code;
	} finally {
		await build.close();
	}
}
function publishDepsEntry(root, dir, updateFiles) {
	const pkg = readPackageJson(root);
	if (!Array.isArray(pkg.files)) return;
	const files = pkg.files.filter((item) => typeof item === "string");
	if (filesCoverOutput(files, dir)) return;
	const entry = publishEntryPath(dir);
	if (!updateFiles) throw new Error(`dsh-client-hoist: package.json "files" does not publish ${entry}; add it, or use DshClientHoist({ files: true })`);
	pkg.files = [...files, entry];
	writeFileSync(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
}
async function emitSharedBundles(build, updateFiles) {
	const { root, outDir, share } = build;
	if (build.format !== void 0 && build.format !== "cjs") throw new Error("dsh-client-hoist: the client build must use format \"cjs\", because DSH loads client.js as a module factory");
	const pkg = readPackageJson(root);
	const dir = relativeOutDir(root, outDir);
	const exported = clientExportDirectory(pkg);
	if (exported !== void 0 && exported !== dir) throw new Error(`dsh-client-hoist: exports["./client"] lives in "${exported}" but the build writes client.js to "${dir}"; client.deps.json must sit next to client.js`);
	const deps = {};
	const output = [];
	for (const lib of share) {
		const installed = resolveInstalledPackage(root, packageNameOf(lib));
		const parts = versionParts(installed.version);
		if (parts === void 0) throw new Error(`dsh-client-hoist: ${lib} ${installed.version} is not a semantic version`);
		const code = await bundleSharedLibrary(root, lib, `${lib}@${parts.major}`);
		const hash = createHash("sha256").update(code).digest("hex").slice(0, 8);
		const file = clientFilePath(lib, installed.version, hash);
		deps[lib] = {
			version: installed.version,
			major: parts.major,
			minor: parts.minor,
			file
		};
		output.push({
			path: join(outDir, file),
			code
		});
	}
	mkdirSync(outDir, { recursive: true });
	for (const file of output) writeFileSync(file.path, file.code);
	writeFileSync(join(outDir, DEPS_FILE), `${JSON.stringify({
		format: 1,
		deps
	}, null, 2)}\n`);
	publishDepsEntry(root, dir, updateFiles);
}
function DshClientHoist(options = {}) {
	const updateFiles = options.files ?? true;
	const build = {
		root: process.cwd(),
		outDir: "",
		format: void 0,
		share: [],
		emitted: false
	};
	return {
		name: "dsh-client-hoist",
		tsdownConfig(config) {
			build.root = config.cwd ?? process.cwd();
			const pkg = readPackageJson(build.root);
			build.share = readSharedLibraries(pkg, typeof pkg.name === "string" ? pkg.name : build.root);
			if (build.share.length === 0) return;
			addExternal(config, build.share);
		},
		tsdownConfigResolved(resolved) {
			build.root = resolved.cwd;
			build.outDir = resolved.outDir;
			build.format = resolved.format;
		},
		async writeBundle() {
			if (build.emitted || build.share.length === 0) return;
			build.emitted = true;
			await emitSharedBundles(build, updateFiles);
		}
	};
}
//#endregion
export { DshClientHoist };
