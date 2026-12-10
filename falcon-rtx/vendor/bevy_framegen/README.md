> **Copia para Falcon RTX.** bevy_framegen 0.1.1 sin cambios, salvo FSR 4 con las DLL del FSR SDK 2.4 de AMD en Vulkan: `src/fsr/amd.rs`, el enum `Engine` de `src/fsr/upscaler.rs` y la función `fsr4` de `Cargo.toml`.

# bevy_framegen

[![CI](https://git.connected-rails.org/Connected-Rails/bevy_framegen/badges/workflows/ci.yml/badge.svg?branch=main&event=push)](https://git.connected-rails.org/Connected-Rails/bevy_framegen/actions?workflow=ci.yml)
[![crates.io](https://img.shields.io/crates/v/bevy_framegen.svg)](https://crates.io/crates/bevy_framegen)
[![docs.rs](https://img.shields.io/docsrs/bevy_framegen)](https://docs.rs/bevy_framegen)
[![Bevy 0.20](https://img.shields.io/badge/Bevy-0.20-232326)](https://bevy.org)
[![MSRV](https://img.shields.io/crates/msrv/bevy_framegen)](https://crates.io/crates/bevy_framegen)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://git.connected-rails.org/Connected-Rails/bevy_framegen/src/branch/main/LICENSE)

More frames for [Bevy](https://bevy.org): **frame generation** and **temporal upscaling** with
NVIDIA [DLSS](https://developer.nvidia.com/rtx/dlss) and AMD
[FSR 3.1](https://gpuopen.com/fidelityfx-super-resolution-3/), on Vulkan and DirectX 12, on Linux and
Windows.

|                          | Vulkan, Linux | Vulkan, Windows | DirectX 12, Windows | GPUs            |
|--------------------------|:-------------:|:---------------:|:-------------------:|-----------------|
| FSR 3.1 upscaling        | ✓             | ✓               | ✓                   | any             |
| FSR 3.1 frame generation | ✓             | ✓               | ✓                   | any             |
| DLSS Super Resolution    | ✓             | ✓               | ✓                   | GeForce RTX     |
| DLSS Frame Generation    | ✓             | ✓               | ✓                   | GeForce RTX 40+ |

- **Two components** on a camera, `Upscaling` and `FrameGeneration`, independent of each other. They
  pick what runs on the player's machine, and can be changed, added and removed while the game runs.
- **FSR without an SDK**: AMD ships FSR 3's frame generation as Windows libraries. Here it is WGSL that
  wgpu compiles for either API, so there is nothing to link, install or ship — on Linux either.
- **DLSS without clang**: the few functions NGX needs are declared by hand. One implementation for both
  APIs, multi frame generation (×3, ×4) included.
- **Presentation that keeps time**: generated frames are worth as much as they are evenly spaced. While
  frames are generated, a thread of this crate presents instead of Bevy, so that holding a frame back
  for its moment never holds up the renderer.
- **A user interface that stands still**: what is drawn over the picture is told apart from it and not
  moved along with what is behind.

| bevy_framegen | Bevy | wgpu | FSR   | DLSS SDK |
|---------------|------|------|-------|----------|
| 0.1           | 0.20 | 30   | 3.1.4 | 310.9    |

Every release is published to [crates.io](https://crates.io/crates/bevy_framegen) and, with the
same version, to the Connected Rails cargo registry on
[Forgejo](https://git.connected-rails.org/Connected-Rails/bevy_framegen/packages), whose
[releases](https://git.connected-rails.org/Connected-Rails/bevy_framegen/releases) carry the
changelog and the `.crate` file. To take it from there instead:

```toml
# .cargo/config.toml
[registries.forgejo]
index = "sparse+https://git.connected-rails.org/api/packages/Connected-Rails/cargo/"
```

```toml
# Cargo.toml
[dependencies]
bevy_framegen = { version = "0.1", registry = "forgejo" }
```

## What has been tested

FSR runs in automated tests against scenes whose right answer is known (software Vulkan in CI; by hand
a Radeon RX 7900 XT, on Vulkan and on DirectX 12 through vkd3d-proton): generated frames come within
44–55 dB of the truth. Switching, resizing and presenting were exercised on Wayland and Wine on the same
machine.

DLSS Super Resolution and Frame Generation ran on one NVIDIA GPU, a GeForce RTX 4080 (driver 616.64) on
Windows, with Vulkan and with DirectX 12: ×2 with and without upscaling, DLAA, and switching and resizing
at run time. Multi frame generation (×3 and up, RTX 50) and Linux have not run on NVIDIA hardware.
Everything around the networks runs in automated tests against a stand-in for
NGX that copies instead (`src/dlss/stub.rs`), on Vulkan and DirectX 12, up to ×4, without a complaint
from Vulkan's validation layers. Reports are welcome.

## Quick start

```rust,no_run
use bevy::prelude::*;
use bevy::render::view::Msaa;
use bevy_framegen::prelude::*;

fn main() {
    App::new()
        // Before DefaultPlugins: DLSS takes part in creating the Vulkan device.
        .add_plugins(FrameGenPlugin::default())
        .add_plugins(DefaultPlugins)
        .add_systems(Startup, setup)
        .run();
}

fn setup(mut commands: Commands) {
    commands.spawn((
        Camera3d::default(),
        // Both reconstruct from single-sampled frames.
        Msaa::Off,
        // Renders 2/3 of the resolution per axis and reconstructs the rest.
        Upscaling::default(),
        // Presents two frames for every rendered one.
        FrameGeneration::default(),
    ));
}
```

`examples/showcase.rs` has a scene and keys for everything
(`cargo run --release --example showcase`).

The renderer needs to be Bevy's default one with prepasses: the techniques read the depth and the
motion vectors they write, so whatever has no motion vectors ghosts, as it does with Bevy's TAA.

## Upscaling

`Upscaling` replaces other temporal anti-aliasing (take off `TemporalAntiAliasing`):

| field       | default   | meaning                                                                 |
|-------------|-----------|-------------------------------------------------------------------------|
| `technique` | `Auto`    | `Auto` is DLSS where it runs, otherwise FSR; `Dlss` and `Fsr` insist      |
| `quality`   | `Quality` | resolution rendered at, per axis: `NativeAa` 1, `Quality` 1/1.5, `Balanced` 1/1.7, `Performance` 1/2, `UltraPerformance` 1/3 |
| `sharpness` | `0.0`     | sharpening of the result (FSR; with DLSS use Bevy's `ContrastAdaptiveSharpening`) |
| `reset`     | `false`   | set it on a camera cut; goes back by itself                             |

The component brings `Hdr`, the prepasses, `TemporalJitter` and `MipBias`. Taking only `Upscaling` off
again leaves those, which changes nothing about the picture; `remove_with_requires::<Upscaling>()` takes
them along, and with them the prepasses a `FrameGeneration` on the same camera needs.

The world is drawn into a corner of the camera's textures, at the resolution rendered. Bevy says so with
`MainPassResolutionOverride`, and its own DLSS leaves it at that, but most of Bevy does not read it:
lights, ambient occlusion and what is transmissive went by the full size and were drawn in the wrong
places. Until the picture is upscaled, this crate has the camera be the size it is drawn at, and in
shaders `View::viewport` is that size too; it is whole again from `FrameGenSystems::Upscale` on. A
custom render pass before it sets its viewport from the camera (`Viewport::from_viewport_and_override`,
as Bevy's passes do). Something that is to be a pixel of the finished picture wide is
`exp2(view.mip_bias + 1.0)` pixels of the drawn one wide, where the bias is −1 or less.

Upscalers are built in the background. Until one is there (tenths of a second on Vulkan, seconds where
DXC compiles FSR's shaders for the first time) the camera renders at full resolution. The same while a
window is being resized.

## Frame generation

`FrameGeneration` belongs on the camera that covers a window, one per window:

| field        | default | meaning                                                                    |
|--------------|---------|----------------------------------------------------------------------------|
| `technique`  | `Auto`  | as above                                                                   |
| `multiplier` | `2`     | presented frames for each rendered one; clamped to what the technique does: 2 for FSR, up to 4 and more for DLSS on an RTX 50 |
| `protect_ui` | `true`  | keeps the user interface still; costs a copy of the frame                    |
| `reset`      | `false` | set it on a camera cut; goes back by itself                                |
| `debug`      | `Off`   | `OnlyGenerated` shows nothing but generated frames, `Internals` how FSR got there |

Everything drawn after post-processing counts as user interface: Bevy UI (the default feature `ui`
takes care of the order), other cameras on the same window, or your own pass ordered after
`FrameGenSystems::CaptureHudless`.

Worth knowing:

- It makes motion smoother, not input faster: a rendered frame is held back half a frame time so that
  the generated one can go first. Leave it to the player, and start from 50 or 60 rendered frames a
  second.
- A generated frame is a presented frame: with v-sync, ×2 on a 120 Hz screen renders 60.
- Cap the frame rate by rendered frames, not presented ones. `FrameGenerationStats` counts both.
- Motion blur should be halved: it covers the time to the next *presented* frame.

## What runs here

`FrameGenSupport` is a resource from the moment the renderer is up, for settings menus:

```rust,no_run
use bevy::prelude::*;
use bevy_framegen::prelude::*;

fn offer(support: Res<FrameGenSupport>) {
    if support.upscaling(Technique::Dlss).is_some() {
        info!("offer DLSS");
    }
    for multiplier in 2..=support.max_multiplier(Technique::Auto) {
        info!("offer frame generation x{multiplier}");
    }
}
```

FSR needs the wgpu features in `fsr::required_features()`, which desktop GPUs of the last years have
on both APIs. On DirectX 12 one of them, subgroups, needs the DXC shader compiler: enable Bevy's
`statically-linked-dxc` or ship `dxcompiler.dll`.

## DLSS

DLSS is NVIDIA's, and proprietary: the `dlss` feature links its SDK, under
[NVIDIA's licence](https://github.com/NVIDIA/DLSS/blob/main/LICENSE.txt). Either let the build script
download the parts it needs:

```toml
[dependencies]
bevy_framegen = { version = "0.1", features = ["dlss", "auto-install"] }
```

or set `DLSS_SDK` to a checkout of [NVIDIA/DLSS](https://github.com/NVIDIA/DLSS) 310.9. Then name your
application:

```rust,no_run
use bevy_framegen::prelude::*;

// A UUID made up for the game, once.
let plugin = FrameGenPlugin::new(FrameGenSettings::with_dlss(
    "c0a1f5de-0000-4000-8000-000000000000",
));
```

The networks are in libraries loaded at run time. `cargo run` finds them on its own, for as long as the
executable is in the target directory or `DLSS_SDK` is set; ship them next to your executable:

|         | Super Resolution                  | Frame Generation                   |
|---------|-----------------------------------|------------------------------------|
| Windows | `nvngx_dlss.dll`                  | `nvngx_dlssg.dll`                  |
| Linux   | `libnvidia-ngx-dlss.so.310.9.16`  | `libnvidia-ngx-dlssg.so.310.9.16`  |

(`auto-install` puts them into `target/**/dlss-sdk/`, NVIDIA's licence next to them.) Without the
libraries, without an RTX GPU or with too old a driver, `FrameGenSupport` says so and `Auto` uses FSR.

DLSS on Vulkan needs Bevy's `raw_vulkan_init`, which makes Bevy use Vulkan whatever `WGPU_BACKEND`
says. To use DirectX 12 in such a build, create the renderer with `bevy_framegen::render_creation`.
Do not enable Bevy's own `dlss` feature along with this one. `raw_vulkan_init` does not build for macOS:
a game that does has to enable `dlss` in a `[target.'cfg(…)'.dependencies]` section for the others.

## Limitations

- Perspective cameras without MSAA, that cover their whole target. One frame-generating camera per
  window.
- FSR is 3.1, the analytical one. AMD's FSR 4 is a closed library for Windows and newer Radeons.
- No NVIDIA Reflex, which NVIDIA expects of games that ship DLSS Frame Generation: generated frames cost
  latency, and Reflex wins some of it back. On Vulkan it is `VK_NV_low_latency2`, which has to be chained
  to swapchains and submissions: wgpu 30 has no way to, its trunk does. On DirectX 12 it is NVAPI, which
  this crate does not use.
- Generated frames are presented by this crate, not by the driver: no hardware flip metering
  (`VK_NV_present_metering` waits for the same wgpu), and a GPU that is busy with the next
  frame delays the one that is due. There is one queue in wgpu.
- What reads the depth or motion vectors of the prepass after upscaling finds them at the resolution that
  was rendered, not at the picture's: Bevy's `MotionBlur` and `DepthOfField` look at the wrong pixels on
  an upscaled camera (unless it is `NativeAa`), as they do with Bevy's own DLSS.
- On an upscaled camera, Bevy's `ContactShadows` and screen-space reflections look into the wrong part
  of the depth (take them off), transmissive materials test the wrong pixel of the depth for what is in
  front of them, and a `FogVolume` seen from outside is drawn over the whole picture rather than the
  drawn corner. Gizmo and wireframe lines are as wide in drawn pixels as they are asked to be in
  pixels, so wider on the screen. Light clusters are a frame late when the resolution drawn at changes.
- SDR output. Window screenshots (`Screenshot::window`) do not work while frames are generated, render
  to an image for those.
- With several windows, only resize those Bevy presents while no other generates frames, and close rather
  than despawn them.

## Contributing

See [CONTRIBUTING.md](https://git.connected-rails.org/Connected-Rails/bevy_framegen/src/branch/main/CONTRIBUTING.md): building, tests (cargo-nextest on a
real or software GPU), Conventional Commits and the automatic releases.

## License

Licensed under the [MIT License](https://git.connected-rails.org/Connected-Rails/bevy_framegen/src/branch/main/LICENSE).
It was written for [Connected Rails](https://git.connected-rails.org/Connected-Rails/connected-rails).

FSR is AMD's, MIT, and comes through [sp-fidelity](https://github.com/stevepryde/sp-fidelity), MIT. DLSS
is NVIDIA's and not part of this crate. See
[THIRD_PARTY_LICENSES.md](https://git.connected-rails.org/Connected-Rails/bevy_framegen/src/branch/main/THIRD_PARTY_LICENSES.md).
