#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Run with Emscripten 6.0.12 active. CMake patches a private checkout of libfpv.
set -euo pipefail

src=$(cd "$(dirname "$0")" && pwd)
out="$src/../vendor"
work=${ORBIT_BUILD_DIR:-$(mktemp -d)}
rev=c3c3384474f3fd4eeb3fcf1da99afa0dc38430b4
python=$(uv python find --managed-python 3.12)
export PATH="$(dirname "$python"):$PATH"
export EMSDK_PYTHON="$python"
sdk="$EMSDK/upstream/emscripten"
[[ $(cat "$sdk/emscripten-version.txt") == '"6.0.12"' ]] || { echo "Activate emsdk 6.0.12 first." >&2; exit 1; }

mkdir -p "$work" "$out"
cd "$work"
echo "Build directory: $PWD"
if [[ ! -d libfpv/.git ]]; then
  git init -q libfpv
  git -C libfpv fetch --depth 1 https://github.com/hammerill/libfpv.git "$rev"
  git -C libfpv checkout --detach "$rev"
fi
[[ $(git -C libfpv rev-parse HEAD) == "$rev" ]] || { echo "Choose a fresh ORBIT_BUILD_DIR." >&2; exit 1; }
git -C libfpv submodule update --init --depth 1 --jobs 4 -- third_party/{SimITL,betaflight,fmt,zstd}
# Betaflight's UARTs reach the page instead of being dropped (Configurator support).
cp "$src/serial_ws_web.c" libfpv/src/server/core/serial_ws_web.c
export SOURCE_DATE_EPOCH=$(git -C libfpv log -1 --format=%ct)
emcmake cmake -S libfpv -B libfpv/build/web -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DPython3_EXECUTABLE="$python" -DLIBFPV_BUILD_TESTS=OFF -DLIBFPV_BUILD_EXAMPLES=OFF -DLIBFPV_WITH_OVERLAY=OFF
cmake --build libfpv/build/web --target fpv --parallel "${JOBS:-6}"
em++ -std=c++17 -O3 -fwasm-exceptions -Ilibfpv/include "$src/bridge.cpp" libfpv/build/web/libfpv.a \
  -lidbfs.js --js-library libfpv/src/web/libfpv_web.js --no-entry -sALLOW_MEMORY_GROWTH \
  -sMODULARIZE -sEXPORT_ES6 -sFORCE_FILESYSTEM -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=UTF8ToString,stringToNewUTF8,HEAPF32,HEAPU8,FS -o flight.js

# Avoid introducing npm dependencies or a toolchain requirement for the docs build.
curl -fsSL https://registry.npmjs.org/three/-/three-0.160.1.tgz -o three.tgz
expected='Bgl2wPJypDOZ1stAxwfWAcJ0WQf7QzlptsxkjYiURPz+n5k4RBDLsq+6f9Y75TYxn6aHLcWz+JNmwTOXWrQTBQ=='
[[ $(openssl dgst -sha512 -binary three.tgz | openssl base64 -A) == "$expected" ]] || exit 1
tar -xOf three.tgz package/build/three.module.min.js > "$out/three.js"
tar -xOf three.tgz package/LICENSE > "$out/three.LICENSE.txt"
cp flight.js flight.wasm "$out/"
chmod 644 "$out/flight.wasm"
cp libfpv/LICENSE "$out/GPL-3.0.txt"
{
  cat libfpv/third_party/{fmt/LICENSE.rst,zstd/LICENSE}
  echo "JSON for Modern C++ (MIT)"
  echo "Copyright (c) 2013-2025 Niels Lohmann <https://nlohmann.me>"
  sed -n '/^Permission/,$p' "$out/three.LICENSE.txt"
  cat "$sdk/LICENSE" "$sdk/system/lib/libc/musl/COPYRIGHT" "$sdk/system/lib/libcxx/LICENSE.TXT"
} | sed 's/[[:blank:]]*$//' > "$out/NOTICES.txt"
