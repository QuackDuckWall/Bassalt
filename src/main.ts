import Parser from "./Frontend/parser.ts";
import { transpile, setEmbedSDL2 } from "./runtime/transpiler.ts";
import type { Program } from "./Frontend/ast.ts";

// Try to load embedded SDL2 data (generated during make install)
let __sdl2Embedded = false;
try {
  const { SDL2_BASE64, SDL2_EXT } = await import("./runtime/sdl2_data.ts");
  if (SDL2_BASE64) {
    setEmbedSDL2(true, undefined, SDL2_BASE64, SDL2_EXT);
    __sdl2Embedded = true;
  }
} catch { /* sdl2_data.ts doesn't exist — running from source without embed */ }

const VERSION = "1.0.0";
const args = Deno.args;

// ---- CLI ----
const command = args[0];

if (!command || command === "-h" || command === "--help" || command === "help") {
  printHelp(); Deno.exit(0);
}
if (command === "-v" || command === "--version" || command === "version") {
  console.log(`Bassalt v${VERSION}`); Deno.exit(0);
}
if (command === "run") {
  if (!args[1]) { console.error("\x1b[31mError:\x1b[0m No file specified.\nUsage: bassalt run <file.ba>"); Deno.exit(1); }
  await runFile(args[1]);
} else if (command === "build") {
  if (!args[1]) { console.error("\x1b[31mError:\x1b[0m No file specified.\nUsage: bassalt build <file.ba>"); Deno.exit(1); }
  await buildFile(args[1]);
} else if (command === "repl") {
  repl();
} else if (command.endsWith(".ba")) {
  await runFile(command);
} else {
  console.error(`\x1b[31mError:\x1b[0m Unknown command '${command}'.`);
  console.error("Run 'bassalt --help' for usage.");
  Deno.exit(1);
}

// ---- Help ----
function printHelp() {
  console.log(`
\x1b[1mBassalt v${VERSION}\x1b[0m — A compiled C#-like programming language

\x1b[1mUsage:\x1b[0m
  bassalt run <file.ba>         Run a Bassalt program
  bassalt build <file.ba>       Compile to standalone executable
  bassalt <file.ba>             Shorthand for 'run'
  bassalt repl                  Start interactive REPL

\x1b[1mOptions:\x1b[0m
  -h, --help                    Show help
  -v, --version                 Show version

\x1b[1mExamples:\x1b[0m
  bassalt run hello.ba
  bassalt build main.ba
  bassalt repl
`);
}

// ---- Path Resolution ----
function resolvePath(file: string): string {
  if (file.match(/^[A-Z]:[/\\]/i) || file.startsWith("/")) return file;
  return Deno.cwd() + "/" + file;
}

function resolveRelative(from: string, rel: string): string {
  const dir = from.replace(/[/\\][^/\\]*$/, "");
  return dir + "/" + rel;
}

// ---- Import Resolution ----
function resolveImports(program: Program, filePath: string, seen: Set<string>): Program {
  const absPath = resolvePath(filePath);
  if (seen.has(absPath)) return program;
  seen.add(absPath);

  const newBody = [];
  for (const stmt of program.body) {
    if (stmt.kind === "ImportStatement") {
      // deno-lint-ignore no-explicit-any
      const importPath = (stmt as any).path;
      const fullPath = resolveRelative(absPath, importPath);

      let source: string;
      try {
        source = Deno.readTextFileSync(fullPath);
      } catch {
        throw `Import Error: Cannot find module '${importPath}'`;
      }

      const parser = new Parser();
      const importedProgram = parser.produceAST(source);
      const resolvedImport = resolveImports(importedProgram, fullPath, seen);
      newBody.push(...resolvedImport.body);
    } else {
      newBody.push(stmt);
    }
  }

  program.body = newBody;
  return program;
}

// ---- Run File ----
async function runFile(file: string) {
  const path = resolvePath(file);
  try { await Deno.stat(path); } catch {
    console.error(`\x1b[31mBassalt Error:\x1b[0m File not found: '${file}'`); Deno.exit(1);
  }
  if (!file.endsWith(".ba")) {
    console.error(`\x1b[31mBassalt Error:\x1b[0m Expected a .ba file, got '${file}'`); Deno.exit(1);
  }

  const source = await Deno.readTextFile(path);
  const sourceLines = source.split("\n");

  let program: Program;
  try {
    const parser = new Parser();
    program = parser.produceAST(source);
    program = resolveImports(program, path, new Set());
  } catch (e) { formatError(e, file, sourceLines); Deno.exit(1); }

  try {
    const jsCode = transpile(program);
    new Function(jsCode)();
  } catch (e) { formatError(e, file, sourceLines); Deno.exit(1); }
}

// ---- Build File ----
async function buildFile(file: string) {
  const path = resolvePath(file);
  try { await Deno.stat(path); } catch {
    console.error(`\x1b[31mBassalt Error:\x1b[0m File not found: '${file}'`); Deno.exit(1);
  }
  if (!file.endsWith(".ba")) {
    console.error(`\x1b[31mBassalt Error:\x1b[0m Expected a .ba file, got '${file}'`); Deno.exit(1);
  }

  const source = await Deno.readTextFile(path);
  const outputName = file.replace(/\.ba$/, "");

  console.log(`\x1b[36mCompiling\x1b[0m ${file}...`);

  let program: Program;
  try {
    const parser = new Parser();
    program = parser.produceAST(source);
    program = resolveImports(program, path, new Set());
  } catch (e) { formatError(e, file, source.split("\n")); Deno.exit(1); }

  // SDL2 is embedded in the bassalt CLI itself (from make install)
  // No need to embed per-game — it's already in the transpiler

  const jsCode = transpile(program);

  // Reset embed state
  // Write standalone JS runner
  const jsFile = outputName + ".__build.ts";
  const wrapper = `// Auto-generated by Bassalt compiler\n${jsCode}`;
  await Deno.writeTextFile(jsFile, wrapper);
  console.log(`\x1b[36mTranspiled\x1b[0m → JavaScript`);

  // Compile to native binary
  const ext = Deno.build.os === "windows" ? ".exe" : "";
  console.log(`\x1b[36mBuilding\x1b[0m → ${outputName}${ext}`);
  const cmd = new Deno.Command("deno", {
    args: ["compile", "--no-check", "--allow-all", "--output", outputName, jsFile],
    stdout: "piped",
    stderr: "piped",
  });
  const result = await cmd.output();

  // Clean up build file
  try { await Deno.remove(jsFile); } catch { /* ok */ }

  if (result.code === 0) {
    const binPath = outputName + ext;
    const size = (await Deno.stat(binPath)).size;
    const sizeStr = size > 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${(size / 1024).toFixed(0)} KB`;
    console.log(`\x1b[32mDone!\x1b[0m ${binPath} (${sizeStr})`);
  } else {
    const stderr = new TextDecoder().decode(result.stderr);
    console.error(`\x1b[31mBuild failed:\x1b[0m ${stderr.trim()}`);
    Deno.exit(1);
  }
}

// ---- Error Formatting ----
// deno-lint-ignore no-explicit-any
function formatError(e: any, file: string, sourceLines: string[]) {
  if (e && e.type && e.message) {
    console.error(`\n\x1b[31mBassalt ${e.type}:\x1b[0m ${e.message}`);
    if (e.hint) console.error(`  \x1b[33mHint:\x1b[0m ${e.hint}`);
    console.error(`  \x1b[90min ${file}\x1b[0m`);
    return;
  }
  if (e instanceof ReferenceError) {
    console.error(`\n\x1b[31mBassalt NameError:\x1b[0m '${e.message.split(" ")[0]}' is not defined.`);
    console.error(`  \x1b[33mHint:\x1b[0m Check for typos or make sure it's declared before use.`);
    console.error(`  \x1b[90min ${file}\x1b[0m`);
    return;
  }
  if (e instanceof TypeError) {
    console.error(`\n\x1b[31mBassalt TypeError:\x1b[0m ${e.message}`);
    console.error(`  \x1b[90min ${file}\x1b[0m`);
    return;
  }
  const msg = String(e);
  const lineMatch = msg.match(/\[line (\d+)\]/);
  if (lineMatch) {
    const lineNum = parseInt(lineMatch[1]);
    const errorType = msg.includes("Syntax") ? "SyntaxError" : msg.includes("Type") ? "TypeError" : "Error";
    const cleanMsg = msg.replace(/\x1b\[\d+m/g, "").replace(/^.*\[line \d+\]:\s*/, "");
    console.error(`\n\x1b[31mBassalt ${errorType}\x1b[0m [${file}:${lineNum}]`);
    console.error(`  ${cleanMsg.trim()}`);
    if (lineNum > 0 && lineNum <= sourceLines.length) {
      console.error("");
      if (lineNum > 1) console.error(`  \x1b[90m${String(lineNum - 1).padStart(4)} |\x1b[0m ${sourceLines[lineNum - 2]}`);
      console.error(`  \x1b[31m${String(lineNum).padStart(4)} |\x1b[0m ${sourceLines[lineNum - 1]}`);
      if (lineNum < sourceLines.length) console.error(`  \x1b[90m${String(lineNum + 1).padStart(4)} |\x1b[0m ${sourceLines[lineNum]}`);
    }
    return;
  }
  console.error(`\n\x1b[31mBassalt Error:\x1b[0m ${msg}`);
  console.error(`  \x1b[90min ${file}\x1b[0m`);
}

// ---- REPL ----
function repl() {
  console.log(`\x1b[1mBassalt v${VERSION}\x1b[0m — Type 'exit' to quit.`);
  while (true) {
    const input = prompt("\x1b[36m>\x1b[0m ");
    if (!input || input === "exit" || input === "quit") { console.log("Goodbye."); Deno.exit(0); }
    try {
      const parser = new Parser();
      const program = parser.produceAST(input);
      new Function(transpile(program))();
    } catch (e) {
      // deno-lint-ignore no-explicit-any
      const err = e as any;
      if (err?.type) console.error(`\x1b[31m${err.type}:\x1b[0m ${err.message}`);
      else if (err instanceof ReferenceError) console.error(`\x1b[31mNameError:\x1b[0m ${err.message}`);
      else console.error(`\x1b[31mError:\x1b[0m ${String(e).replace(/\x1b\[\d+m/g, "")}`);
    }
  }
}
