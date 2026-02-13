# Bassalt Makefile
DENO = deno
SRC = src/main.ts
FLAGS = --allow-all --unstable-ffi --no-check

.PHONY: help run build repl test test-pong install clean embed-sdl2

help:
	@echo "Bassalt Build System"
	@echo ""
	@echo "  make run FILE=game.ba       Run a .ba file"
	@echo "  make build FILE=game.ba     Compile to .exe"
	@echo "  make repl                   Start interactive REPL"
	@echo "  make test                   Run all tests"
	@echo "  make test-pong              Run the Pong game"
	@echo "  make install                Build bassalt CLI (requires SDL2)"
	@echo "  make clean                  Remove build artifacts"

run:
	$(DENO) run $(FLAGS) $(SRC) run $(FILE)

build:
	$(DENO) run $(FLAGS) $(SRC) build $(FILE)

repl:
	$(DENO) run $(FLAGS) $(SRC) repl

test:
	@echo "=== Running tests ==="
	$(DENO) run $(FLAGS) $(SRC) run tests/fib.ba
	@echo ""
	@echo "=== All tests passed ==="

test-pong:
	$(DENO) run $(FLAGS) $(SRC) run tests/pong.ba

# Embed SDL2 binary data into the compiler source
embed-sdl2:
	@echo "Embedding SDL2 into compiler..."
	$(DENO) eval "\
		const os = Deno.build.os; \
		const names = os === 'windows' ? ['SDL2.dll'] : os === 'darwin' ? ['/opt/homebrew/lib/libSDL2.dylib','/usr/local/lib/libSDL2.dylib'] : ['/usr/lib/x86_64-linux-gnu/libSDL2-2.0.so.0','/usr/lib/libSDL2.so']; \
		let sdlPath = ''; \
		for (const p of names) { try { Deno.statSync(p); sdlPath = p; break; } catch {} } \
		if (!sdlPath) { console.error('SDL2 not found. Install SDL2 first.'); Deno.exit(1); } \
		console.log('Found:', sdlPath); \
		const data = Deno.readFileSync(sdlPath); \
		const chunks = []; \
		for (let i = 0; i < data.length; i += 32768) { chunks.push(String.fromCharCode(...data.subarray(i, Math.min(i+32768, data.length)))); } \
		const b64 = btoa(chunks.join('')); \
		const ext = os === 'windows' ? 'dll' : os === 'darwin' ? 'dylib' : 'so'; \
		Deno.writeTextFileSync('src/runtime/sdl2_data.ts', 'export const SDL2_BASE64 = \"' + b64 + '\";\nexport const SDL2_EXT = \"' + ext + '\";\n'); \
		console.log('Embedded', (data.length/1024/1024).toFixed(1), 'MB as sdl2_data.ts'); \
	"

# Build the bassalt CLI with SDL2 embedded
install: embed-sdl2
	$(DENO) compile $(FLAGS) --output bassalt $(SRC)
	@echo "Built bassalt CLI"

clean:
	-rm -f *.exe *.__build.ts src/runtime/sdl2_data.ts 2>/dev/null
	@echo "Cleaned"
