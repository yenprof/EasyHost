import fs from "node:fs/promises";
import path from "node:path";
import { assertInsideFolder, resolveInsideFolder } from "./security.js";

export interface ProjectFolderInspection {
  entrypoint: "built" | "source" | "missing";
  framework?: string;
  projectName?: string;
  summary: string;
  basePath?: string;
  recommendation?: {
    folder: string;
    title: string;
    detail: string;
  };
}

export async function inspectProjectFolder(folder: string): Promise<ProjectFolderInspection> {
  if (!path.isAbsolute(folder)) throw new Error("Enter an absolute project folder path.");

  let root: string;
  try {
    root = await fs.realpath(folder);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) throw new Error(`Folder "${folder}" does not exist. Check the path and try again.`);
    throw error;
  }
  if (!(await fs.stat(root)).isDirectory()) throw new Error(`"${folder}" is not a folder. Choose a project directory.`);

  const packageJson = await readProjectFile(root, "package.json");
  const project = packageJson ? readProjectMetadata(packageJson.content) : undefined;
  const framework = project ? detectFramework(project.dependencies) : undefined;
  const projectName = project?.projectName ?? defaultProjectName(root);
  const withMetadataWarning = (summary: string) =>
    project?.warning ? `${summary} ${project.warning}` : summary;
  const rootIndex = await readProjectFile(root, "index.html");
  const rootHtml = rootIndex?.content;
  const sourceEntry = rootHtml ? findUncompiledEntry(rootHtml) : undefined;
  const builtOutput = await findBuiltOutput(root);

  if (sourceEntry) {
    const builtHtml = builtOutput ? (await readProjectFile(root, path.join(builtOutput.name, "index.html")))?.content : undefined;
    const basePath = builtHtml ? getStaticBasePath(builtHtml) : undefined;
    const frameworkLabel = framework ? `${framework} ` : "";
    const summary = withMetadataWarning(builtOutput
      ? `${frameworkLabel}source entry "${sourceEntry}" cannot run as static files. A built site is ready at "${builtOutput.path}".`
      : `${frameworkLabel}source entry "${sourceEntry}" cannot run as static files. Build the project first${project?.hasBuildScript ? ' with "npm run build"' : ""}, then select its output folder.`);
    return {
      entrypoint: "source",
      ...(framework ? { framework } : {}),
      projectName,
      summary,
      ...(basePath ? { basePath } : {}),
      ...(builtOutput ? {
        recommendation: {
          folder: builtOutput.path,
          title: `Use ${builtOutput.name} build`,
          detail: basePath
            ? `The build uses base path "${basePath}". EasyHost will open it at that path automatically.`
            : "This folder contains the compiled site files."
        }
      } : {})
    };
  }

  if (rootHtml) {
    const basePath = getStaticBasePath(rootHtml);
    return {
      entrypoint: "built",
      ...(framework ? { framework } : {}),
      projectName,
      summary: withMetadataWarning(basePath
        ? `A site entry page was found. Its assets use "${basePath}"; EasyHost will handle that path locally.`
        : "A site entry page was found and is ready to serve."),
      ...(basePath ? { basePath } : {})
    };
  }

  if (builtOutput) {
    const builtHtml = (await readProjectFile(root, path.join(builtOutput.name, "index.html")))?.content;
    const basePath = builtHtml ? getStaticBasePath(builtHtml) : undefined;
    return {
      entrypoint: "missing",
      ...(framework ? { framework } : {}),
      projectName,
      summary: withMetadataWarning(`This folder has no index.html. A built site exists at "${builtOutput.path}".`),
      ...(basePath ? { basePath } : {}),
      recommendation: {
        folder: builtOutput.path,
        title: `Use ${builtOutput.name} build`,
        detail: basePath
          ? `The build uses base path "${basePath}". EasyHost will open it at that path automatically.`
          : "This folder contains the compiled site files."
      }
    };
  }

  const summary = framework && project?.hasBuildScript
    ? `${framework} project detected, but no built index.html was found. Run "npm run build", then choose the generated output folder.`
    : "No index.html or common build output was found. Choose a built static-site folder or use the project's development server.";
  return {
    entrypoint: "missing",
    ...(framework ? { framework } : {}),
    projectName,
    summary: withMetadataWarning(summary)
  };
}

export function getStaticBasePath(html: string): string | undefined {
  const references = readHtmlReferences(html);
  const prefixes = new Set<string>();
  for (const reference of references) {
    if (!reference.startsWith("/") || reference.startsWith("//")) continue;
    const assetIndex = reference.indexOf("/assets/");
    if (assetIndex >= 0) prefixes.add(reference.slice(0, assetIndex + 1));
  }
  if (prefixes.size !== 1) return undefined;
  const [prefix] = prefixes;
  return prefix && prefix !== "/" ? prefix : undefined;
}

export function findUncompiledEntry(html: string): string | undefined {
  for (const source of readHtmlReferences(html, "src")) {
    if (/^(?:\.\/)?src\/.*\.(?:ts|tsx|jsx)(?:[?#].*)?$/i.test(source) ||
      /^\/src\/.*\.(?:ts|tsx|jsx)(?:[?#].*)?$/i.test(source) ||
      source === "/@vite/client") return source;
  }
  return undefined;
}

export async function assertStaticAssetsExist(root: string, html: string, basePath?: string): Promise<void> {
  const references = readHtmlReferences(html);
  for (const reference of references) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|data:)/i.test(reference)) continue;
    let pathname: string;
    try {
      pathname = new URL(reference, `http://easyhost.local${basePath ?? "/"}`).pathname;
      pathname = decodeURIComponent(pathname);
    } catch {
      throw new Error(`The built page contains an invalid asset path "${reference}". Rebuild the site and try again.`);
    }
    if (basePath && pathname.startsWith(basePath)) pathname = `/${pathname.slice(basePath.length)}`;
    const candidate = resolveInsideFolder(root, pathname);
    let realPath: string;
    try {
      realPath = await fs.realpath(candidate);
    } catch (error) {
      if (hasErrorCode(error, "ENOENT")) {
        throw new Error(`The built page references missing file "${reference}". Rebuild the project and select the folder containing its complete build output.`);
      }
      throw error;
    }
    assertInsideFolder(root, realPath);
    if (!(await fs.stat(realPath)).isFile()) {
      throw new Error(`The built page references "${reference}", but it is not a file. Rebuild the project and try again.`);
    }
  }
}

async function readProjectFile(root: string, relativePath: string): Promise<{ path: string; content: string } | undefined> {
  let realPath: string;
  try {
    realPath = await fs.realpath(path.join(root, relativePath));
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return undefined;
    throw error;
  }
  assertInsideFolder(root, realPath);
  if (!(await fs.stat(realPath)).isFile()) return undefined;
  return { path: realPath, content: await fs.readFile(realPath, "utf8") };
}

async function findBuiltOutput(root: string): Promise<{ name: string; path: string } | undefined> {
  for (const name of ["dist", "build", "out"]) {
    const index = await readProjectFile(root, path.join(name, "index.html"));
    if (!index) continue;
    const output = await fs.realpath(path.join(root, name));
    assertInsideFolder(root, output);
    return { name, path: output };
  }
  return undefined;
}

function readHtmlReferences(html: string, attribute?: "href" | "src"): string[] {
  const tags = html.matchAll(/<(?:script|link)\b[^>]*>/gi);
  const references: string[] = [];
  for (const [tag] of tags) {
    const attrs = tag.matchAll(/\b(src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi);
    for (const [, name, doubleQuoted, singleQuoted, unquoted] of attrs) {
      if (!attribute || name?.toLowerCase() === attribute) {
        const value = doubleQuoted ?? singleQuoted ?? unquoted;
        if (value) references.push(value);
      }
    }
  }
  return references;
}

function readProjectMetadata(content: string): { dependencies: string[]; hasBuildScript: boolean; projectName?: string; warning?: string } {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return {
      dependencies: [],
      hasBuildScript: false,
      warning: "Project type could not be detected because package.json is invalid JSON; fix it to enable framework suggestions."
    };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      dependencies: [],
      hasBuildScript: false,
      warning: "Project type could not be detected because package.json must contain a JSON object."
    };
  }
  const fields = value as Record<string, unknown>;
  const dependencies = ["dependencies", "devDependencies"]
    .flatMap((key) => {
      const entries = fields[key];
      return typeof entries === "object" && entries !== null && !Array.isArray(entries)
        ? Object.keys(entries)
        : [];
    });
  const scripts = fields.scripts;
  const hasBuildScript = typeof scripts === "object" && scripts !== null && !Array.isArray(scripts) &&
    typeof (scripts as Record<string, unknown>).build === "string";
  const packageName = typeof fields.name === "string" ? fields.name : undefined;
  return {
    dependencies,
    hasBuildScript,
    ...(packageName ? { projectName: formatProjectName(packageName) } : {})
  };
}

function formatProjectName(name: string): string {
  const unscopedName = name.replace(/^@[^/]+\//, "");
  const words = unscopedName.split(/[-_.\s]+/).filter(Boolean);
  return words.map((word) => `${word[0]?.toLocaleUpperCase() ?? ""}${word.slice(1)}`).join(" ");
}

function defaultProjectName(root: string): string {
  const folder = path.basename(root);
  return ["dist", "build", "out"].includes(folder.toLowerCase())
    ? path.basename(path.dirname(root))
    : folder;
}

function detectFramework(dependencies: string[]): string | undefined {
  if (dependencies.includes("vite")) return "Vite";
  if (dependencies.includes("next")) return "Next.js";
  if (dependencies.includes("astro")) return "Astro";
  if (dependencies.includes("react")) return "React";
  if (dependencies.includes("vue")) return "Vue";
  if (dependencies.includes("svelte")) return "Svelte";
  return undefined;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
