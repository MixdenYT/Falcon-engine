#!/usr/bin/env bash
# Compila Falcon RTX para el instalador y deja en falcon-rtx/dist el ejecutable, las bibliotecas de
# NVIDIA DLSS (y del AMD FSR SDK en Windows) y sus licencias. electron-builder lo copia a
# resources/falcon-rtx. Lo usa .github/workflows/releases.yml en Windows x86_64 y Linux x86_64.
set -euo pipefail
# En git-bash, MSYS convierte los argumentos que empiezan por / en rutas de Windows y rompe sparse-checkout.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")"

# Rust en Windows quiere rutas C:/...; git-bash da /c/...
nativa() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
sdk="$(nativa "${RUNNER_TEMP:-/tmp}")/falcon-rtx-sdk"
rm -rf "$sdk" dist
mkdir -p "$sdk" dist/licencias

# Clona una etiqueta con solo las rutas que hacen falta.
traer() {
  local url=$1 etiqueta=$2 carpeta=$3; shift 3
  git clone --quiet --depth 1 --branch "$etiqueta" --filter=blob:none --sparse "$url" "$carpeta"
  git -C "$carpeta" sparse-checkout set --no-cone "$@"
}

dlss="$sdk/dlss"
traer https://github.com/NVIDIA/DLSS.git v310.9.1 "$dlss" /include/ /LICENSE.txt \
  /lib/Windows_x86_64/x64/nvsdk_ngx_d.lib /lib/Windows_x86_64/rel/nvngx_dlss.dll /lib/Windows_x86_64/rel/nvngx_dlssd.dll \
  /lib/Linux_x86_64/libnvsdk_ngx.a /lib/Linux_x86_64/rel/libnvidia-ngx-dlss.so.310.9.1 /lib/Linux_x86_64/rel/libnvidia-ngx-dlssd.so.310.9.1
export DLSS_SDK="$dlss"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    # dlss_wgpu solo necesita las cabeceras de Vulkan, no el SDK entero.
    traer https://github.com/KhronosGroup/Vulkan-Headers.git v1.4.370 "$sdk/vulkan" /include/
    export VULKAN_SDK="$sdk/vulkan"
    [ -d "C:/Program Files/LLVM/bin" ] && export LIBCLANG_PATH="C:/Program Files/LLVM/bin"
    ffx="$sdk/ffx"
    traer https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK.git v2.4.0 "$ffx" \
      /Kits/FidelityFX/signedbin/amd_fidelityfx_loader_vk.dll /Kits/FidelityFX/signedbin/amd_fidelityfx_upscaler_vk.dll /Kits/FidelityFX/docs/license.md
    cargo build --release --locked --features dlss,fsr4
    cp target/release/falcon-rtx.exe "$dlss/lib/Windows_x86_64/rel/nvngx_dlss.dll" "$dlss/lib/Windows_x86_64/rel/nvngx_dlssd.dll" \
      "$ffx/Kits/FidelityFX/signedbin/amd_fidelityfx_loader_vk.dll" "$ffx/Kits/FidelityFX/signedbin/amd_fidelityfx_upscaler_vk.dll" dist/
    cp "$ffx/Kits/FidelityFX/docs/license.md" dist/licencias/AMD-FSR-SDK-licencia.md
    ;;
  Linux)
    sudo apt-get update -q >/dev/null
    sudo apt-get install -y -q libasound2-dev libudev-dev libwayland-dev libxkbcommon-dev libvulkan-dev clang >/dev/null
    export VULKAN_SDK=/usr
    cargo build --release --locked --features dlss
    cp target/release/falcon-rtx "$dlss/lib/Linux_x86_64/rel/libnvidia-ngx-dlss.so.310.9.1" \
      "$dlss/lib/Linux_x86_64/rel/libnvidia-ngx-dlssd.so.310.9.1" dist/
    chmod +x dist/falcon-rtx
    ;;
  *) echo "Falcon RTX no se compila en $(uname -s)" >&2; exit 1 ;;
esac

cp "$dlss/LICENSE.txt" dist/licencias/NVIDIA-DLSS-licencia.txt
cp licencias/NVIDIA-DLSS-avisos.txt vendor/bevy_framegen/LICENSE dist/licencias/
mv dist/licencias/LICENSE dist/licencias/bevy_framegen-licencia.txt
ls -la dist dist/licencias
