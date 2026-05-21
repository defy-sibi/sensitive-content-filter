#!/bin/bash

TARGET=${1:-firefox}

echo "Building for $TARGET..."

# Bundle JS
npx esbuild src/content.js --bundle --outfile=dist/content.js --format=iife --platform=browser
npx esbuild src/background.js --bundle --outfile=dist/background.js --format=iife --platform=browser
npx esbuild src/popup.js --bundle --outfile=dist/popup.js --format=iife --platform=browser

# Copy correct manifest
if [ "$TARGET" = "chrome" ]; then
  cp manifest.chrome.json manifest.json
  echo "✓ Chrome manifest applied"
else
  cp manifest.firefox.json manifest.json
  echo "✓ Firefox manifest applied"
fi

echo "✓ Build complete for $TARGET"
