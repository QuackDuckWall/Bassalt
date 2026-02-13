#!/bin/bash
# Bassalt Installer — Linux / macOS
set -e

echo "=== Bassalt Installer ==="
echo ""

# Detect OS
OS="$(uname -s)"
case "$OS" in
  Linux*)  PLATFORM="linux" ;;
  Darwin*) PLATFORM="macos" ;;
  *)       echo "Unsupported OS: $OS"; exit 1 ;;
esac

echo "Platform: $PLATFORM"

# Install directory
INSTALL_DIR="/usr/local/bin"
if [ ! -w "$INSTALL_DIR" ]; then
  INSTALL_DIR="$HOME/.local/bin"
  mkdir -p "$INSTALL_DIR"
fi

# Check for Deno
if ! command -v deno &>/dev/null; then
  echo "Deno not found. Installing Deno..."
  curl -fsSL https://deno.land/install.sh | sh
  export PATH="$HOME/.deno/bin:$PATH"
fi

# Check for SDL2
echo "Checking SDL2..."
if [ "$PLATFORM" = "macos" ]; then
  if [ ! -f "/opt/homebrew/lib/libSDL2.dylib" ] && [ ! -f "/usr/local/lib/libSDL2.dylib" ]; then
    echo "SDL2 not found. Installing via Homebrew..."
    if command -v brew &>/dev/null; then
      brew install sdl2
    else
      echo "Error: Homebrew not found. Install SDL2 manually: brew install sdl2"
      exit 1
    fi
  fi
elif [ "$PLATFORM" = "linux" ]; then
  if ! ldconfig -p 2>/dev/null | grep -q libSDL2; then
    echo "SDL2 not found. Installing..."
    if command -v apt &>/dev/null; then
      sudo apt install -y libsdl2-dev
    elif command -v dnf &>/dev/null; then
      sudo dnf install -y SDL2-devel
    elif command -v pacman &>/dev/null; then
      sudo pacman -S --noconfirm sdl2
    else
      echo "Error: Cannot auto-install SDL2. Install manually for your distro."
      exit 1
    fi
  fi
fi
echo "SDL2: OK"

# Build
echo ""
echo "Building Bassalt..."
make install

# Install
echo ""
echo "Installing to $INSTALL_DIR..."
cp bassalt "$INSTALL_DIR/bassalt"
chmod +x "$INSTALL_DIR/bassalt"

# Add to PATH if needed
if ! echo "$PATH" | grep -q "$INSTALL_DIR"; then
  SHELL_RC=""
  if [ -f "$HOME/.bashrc" ]; then SHELL_RC="$HOME/.bashrc"; fi
  if [ -f "$HOME/.zshrc" ]; then SHELL_RC="$HOME/.zshrc"; fi
  if [ -n "$SHELL_RC" ]; then
    echo "" >> "$SHELL_RC"
    echo "# Bassalt" >> "$SHELL_RC"
    echo "export PATH=\"$INSTALL_DIR:\$PATH\"" >> "$SHELL_RC"
    echo "Added $INSTALL_DIR to PATH in $SHELL_RC"
    echo "Run: source $SHELL_RC"
  fi
fi

echo ""
echo "=== Bassalt installed! ==="
echo "Run: bassalt --version"
echo ""
bassalt --version 2>/dev/null || echo "(restart your terminal to use 'bassalt')"
