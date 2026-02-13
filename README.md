# Bassalt

A compiled C#-like programming language with SDL2 game development support.

## Install

**Windows** (PowerShell):
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

**macOS / Linux**:
```bash
chmod +x install.sh && ./install.sh
```

After install, `bassalt` is available system-wide.

## Quick Start

```bash
# Run a program
bassalt run hello.ba

# Or with make
make run FILE=tests/fib.ba

# Build to standalone .exe
make build FILE=tests/pong.ba

# Start REPL
make repl

# Run tests
make test
```

Or directly with Deno:

```bash
deno run --allow-all src/main.ts run tests/fib.ba
deno run --allow-all src/main.ts build game.ba
deno run --allow-all src/main.ts repl
```

## Hello World

```csharp
print("Hello, World!")
```

## Features

- **C#-like syntax** — classes, inheritance, interfaces, generics, enums
- **Static typing** — `int`, `float`, `string`, `bool`, `char`, arrays, Lists
- **OOP** — classes, constructors, methods, properties, abstract classes, `extends`, `implements`
- **Control flow** — if/else, while, for, foreach, switch, try/catch, ternary
- **Lambdas** — `(x) => x * 2`, used with `.Map()`, `.Filter()`, `.Reduce()`
- **Coroutines** — `coroutine` + `yield` for generators and async patterns
- **String interpolation** — `$"Hello {name}, {2 + 3} is five"`
- **Imports** — `import "other.ba"` for multi-file projects
- **Standard library** — `using System`, `using System.IO`, `using System.Collections`
- **SDL2 graphics** — `using System.Graphics` for game development
- **FFI** — call any native C library via `FFI.Load()`
- **Bitwise operators** — `&`, `|`, `^`, `~`, `<<`, `>>`
- **Compiles to .exe** — standalone executable with SDL2 embedded

## Game Development

```csharp
using System
using System.Graphics

Window window = new Window("My Game", 800, 600)
Renderer renderer = window.CreateRenderer()

bool running = true
while (running) {
    while (SDL.PollEvent()) {
        if (SDL.EventType == SDL.QUIT) { running = false }
    }

    renderer.Clear(Color.Black)
    renderer.SetColor(Color.Red)
    renderer.FillRect(100, 100, 50, 50)
    renderer.FillCircle(400, 300, 40)
    renderer.Present()
}

renderer.Destroy()
window.Close()
SDL.Quit()
```

## Standard Library

| Namespace | Classes |
|-----------|---------|
| `using System` | Math, Console, Environment, Convert, Stopwatch, DateTime |
| `using System.IO` | File, Directory, Path |
| `using System.Collections` | Dictionary, List, Array extras (Map, Filter, Reduce, Sum, etc.) |
| `using System.Graphics` | Window, Renderer, BMPTexture, Sprite, AudioDevice, Gamepad, Color, Key, SDL |

## Build Commands

```
make run FILE=game.ba          Run a .ba file
make build FILE=game.ba        Compile to .exe
make repl                      Start interactive REPL
make test                      Run all tests
make test-pong                 Run the Pong game
make install                   Compile bassalt CLI to .exe
make clean                     Remove build artifacts
```

## CLI

```
bassalt run <file.ba>          Run a program
bassalt build <file.ba>        Compile to .exe
bassalt <file.ba>              Shorthand for run
bassalt repl                   Interactive mode
bassalt -h                     Help
bassalt -v                     Version
```

## Project Structure

```
Bassalt/
├── Makefile                   Build system
├── README.md                  This file
├── LICENSE                    MIT license
├── docs/
│   └── index.html             Language reference
├── src/
│   ├── main.ts                CLI entry point
│   ├── Frontend/              Lexer, parser, AST
│   └── runtime/               Transpiler, VM, standard library
└── tests/
    ├── fib.ba                 Fibonacci benchmark
    └── pong.ba                Pong game (SDL2)
```

## Requirements

**Using Bassalt (pre-built):** Nothing. Just the `bassalt` executable.

**Building from source:**
- [Deno](https://deno.land/)
- SDL2 (gets embedded into the compiler during build)
  - **Windows:** Place `SDL2.dll` in repo root
  - **macOS:** `brew install sdl2`
  - **Linux:** `sudo apt install libsdl2-dev`
- Run `make install` — SDL2 is baked into `bassalt` permanently

## Documentation

Open `docs/index.html` in a browser for the full language reference.

## License

MIT
