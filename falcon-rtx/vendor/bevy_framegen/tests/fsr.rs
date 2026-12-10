//! FSR on a real device, with synthetic scenes whose right answer is known.
#![cfg(feature = "fsr")]

mod common;

use bevy_framegen::fsr::{FsrFrameGenerator, FsrGenerateInputs, FsrUpscaleInputs, FsrUpscaler};
use common::{Gpu, gpu, pattern, psnr};
use half::f16;
use wgpu::TextureFormat::{R32Float, Rg16Float, Rgba8Unorm, Rgba16Float};

const NEAR: f32 = 0.1;
const FOV: f32 = std::f32::consts::FRAC_PI_4;

/// One layer of a scene: what is at a pixel, how deep, and how fast it moves.
#[derive(Clone, Copy)]
struct Sample {
    color: [f32; 3],
    /// View-space distance.
    distance: f32,
    /// Pixels per frame.
    velocity: [f32; 2],
}

/// A picture of `scene` at time `t` (in frames), as display-encoded bytes.
fn picture(size: [u32; 2], t: f32, scene: impl Fn(f32, f32, f32) -> Sample) -> Vec<[u8; 4]> {
    pixels(size)
        .map(|[x, y]| {
            let [r, g, b] = scene(x, y, t).color.map(|v| (v * 255.0).round() as u8);
            [r, g, b, 255]
        })
        .collect()
}

fn pixels([width, height]: [u32; 2]) -> impl Iterator<Item = [f32; 2]> {
    (0..height).flat_map(move |y| (0..width).map(move |x| [x as f32 + 0.5, y as f32 + 0.5]))
}

fn floats(bytes: &[u8]) -> impl Iterator<Item = f32> {
    bytes
        .chunks(4)
        .flat_map(|t| [t[0], t[1], t[2]])
        .map(|v| f32::from(v) / 255.0)
}

/// Runs the frame generator over frames 0 to `last` and returns what it put between the last two,
/// next to what belongs there. `hud` is drawn over the picture and kept out of the hudless one.
fn interpolate(
    gpu: &Gpu,
    size: [u32; 2],
    last: u32,
    scene: impl Fn(f32, f32, f32) -> Sample + Copy,
    hud: Option<fn(f32, f32) -> Option<[f32; 3]>>,
) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    interpolate_with_cut(gpu, size, last, scene, hud, 0)
}

/// The same, with a cut at frame `cut`.
fn interpolate_with_cut(
    gpu: &Gpu,
    size: [u32; 2],
    last: u32,
    scene: impl Fn(f32, f32, f32) -> Sample + Copy,
    hud: Option<fn(f32, f32) -> Option<[f32; 3]>>,
    cut: u32,
) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let over = |x: f32, y: f32, t: f32| {
        let mut sample = scene(x, y, t);
        if let Some(color) = hud.and_then(|hud| hud(x, y)) {
            sample.color = color;
        }
        sample
    };
    let mut generator = FsrFrameGenerator::new(&gpu.device, size, size, hud.is_some()).unwrap();
    let color = gpu.texture(size, Rgba8Unorm);
    let hudless = gpu.texture(size, Rgba8Unorm);
    let depth = gpu.texture(size, R32Float);
    let motion = gpu.texture(size, Rg16Float);
    let output = gpu.texture(size, Rgba8Unorm);
    for frame in 0..=last {
        let t = frame as f32;
        gpu.write(&color, &picture(size, t, over));
        gpu.write(&hudless, &picture(size, t, scene));
        let depths: Vec<f32> = pixels(size)
            .map(|[x, y]| NEAR / scene(x, y, t).distance)
            .collect();
        gpu.write(&depth, &depths);
        // As Bevy's prepass writes them: how far it came, in texture coordinates.
        let motions: Vec<[f16; 2]> = pixels(size)
            .map(|[x, y]| {
                let [vx, vy] = scene(x, y, t).velocity;
                [vx / size[0] as f32, vy / size[1] as f32].map(f16::from_f32)
            })
            .collect();
        gpu.write(&motion, &motions);
        let encoder = gpu.device.create_command_encoder(&Default::default());
        let encoder = generator
            .record(
                encoder,
                &FsrGenerateInputs {
                    color: &color,
                    hudless: hud.is_some().then_some(&hudless),
                    depth: &depth,
                    motion_vectors: &motion,
                    output: &output,
                    motion_vector_scale: [-(size[0] as f32), -(size[1] as f32)],
                    jitter: [0.0; 2],
                    delta_ms: 16.6,
                    near: NEAR,
                    far: 1000.0,
                    fov_y: FOV,
                    camera_position: [0.0; 3],
                    camera_axes: [[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]],
                    frame_id: u64::from(frame),
                    reset: frame == 0 || frame == cut,
                    debug_view: false,
                },
            )
            .unwrap();
        gpu.queue.submit([encoder.finish()]);
    }
    let between = picture(size, last as f32 - 0.5, over).concat();
    let shown = picture(size, last as f32, over).concat();
    (gpu.read(&output), between, shown)
}

fn save(name: &str, size: [u32; 2], rgba: &[u8]) {
    if let Some(dir) = std::env::var_os("BEVY_FRAMEGEN_DUMP") {
        let mut ppm = format!("P6 {} {} 255\n", size[0], size[1]).into_bytes();
        ppm.extend(rgba.chunks(4).flat_map(|t| [t[0], t[1], t[2]]));
        std::fs::write(std::path::Path::new(&dir).join(format!("{name}.ppm")), ppm).unwrap();
    }
}

#[test]
fn a_panning_picture_lands_half_way() {
    let Some(gpu) = gpu() else { return };
    let size = [640, 360];
    let velocity = [9.0, 4.0];
    let scene = |x: f32, y: f32, t: f32| Sample {
        color: pattern(x - t * velocity[0], y - t * velocity[1]),
        distance: 10.0,
        velocity,
    };
    let (generated, between, shown) = interpolate(gpu, size, 8, scene, None);
    save("pan_generated", size, &generated);
    save("pan_expected", size, &between);
    let hit = psnr(floats(&generated), floats(&between));
    let miss = psnr(floats(&shown), floats(&between));
    eprintln!("generated {hit:.1} dB, frame repeated {miss:.1} dB");
    assert!(hit > 30.0 && hit > miss + 10.0);
}

#[test]
fn a_moving_object_lands_half_way_over_a_still_background() {
    let Some(gpu) = gpu() else { return };
    let size = [640, 360];
    let scene = |x: f32, y: f32, t: f32| {
        let left = 120.0 + 12.0 * t;
        if (left..left + 120.0).contains(&x) && (110.0..250.0).contains(&y) {
            let [r, g, b] = pattern(x - left + 900.0, y);
            Sample {
                color: [0.4 + 0.6 * r, g * 0.4, b * 0.4],
                distance: 3.0,
                velocity: [12.0, 0.0],
            }
        } else {
            Sample {
                color: pattern(x, y),
                distance: 20.0,
                velocity: [0.0; 2],
            }
        }
    };
    let (generated, between, shown) = interpolate(gpu, size, 8, scene, None);
    save("object_generated", size, &generated);
    save("object_expected", size, &between);
    let hit = psnr(floats(&generated), floats(&between));
    let miss = psnr(floats(&shown), floats(&between));
    eprintln!("generated {hit:.1} dB, frame repeated {miss:.1} dB");
    assert!(hit > 30.0 && hit > miss + 6.0);
}

#[test]
fn the_interface_stays_where_it_is() {
    let Some(gpu) = gpu() else { return };
    let size = [640, 360];
    let velocity = [10.0, 0.0];
    let scene = |x: f32, y: f32, t: f32| Sample {
        color: pattern(x - t * velocity[0], y),
        distance: 10.0,
        velocity,
    };
    fn hud(x: f32, y: f32) -> Option<[f32; 3]> {
        ((260.0..380.0).contains(&x) && (150.0..210.0).contains(&y)).then(|| {
            if ((x / 6.0) as i32 + (y / 6.0) as i32) % 2 == 0 {
                [1.0; 3]
            } else {
                [0.0; 3]
            }
        })
    }
    let (generated, between, _) = interpolate(gpu, size, 8, scene, Some(hud));
    save("hud_generated", size, &generated);
    let inside = |bytes: &[u8]| -> Vec<f32> {
        bytes
            .chunks(4)
            .zip(pixels(size))
            .filter(|(_, [x, y])| hud(*x, *y).is_some())
            .flat_map(|(t, _)| [t[0], t[1], t[2]].map(|v| f32::from(v) / 255.0))
            .collect()
    };
    let hit = psnr(inside(&generated), inside(&between));
    let whole = psnr(floats(&generated), floats(&between));
    eprintln!("interface {hit:.1} dB, whole picture {whole:.1} dB");
    assert!(hit > 35.0 && whole > 28.0);
}

#[test]
fn a_cut_repeats_the_new_frame() {
    let Some(gpu) = gpu() else { return };
    let size = [320, 180];
    // Two scenes that have nothing to do with each other, the second from frame 6 on.
    let scene = |x: f32, y: f32, t: f32| Sample {
        color: if t < 6.0 {
            pattern(x - 6.0 * t, y)
        } else {
            pattern(1.7 * y + 400.0, 900.0 - x).map(|v| 1.0 - v)
        },
        distance: if t < 6.0 { 10.0 } else { 3.0 },
        velocity: if t < 6.0 { [6.0, 0.0] } else { [0.0; 2] },
    };
    let repeated = |cut| {
        let (generated, _, shown) = interpolate_with_cut(gpu, size, 6, scene, None, cut);
        psnr(floats(&generated), floats(&shown))
    };
    let (told, not_told) = (repeated(6), repeated(0));
    eprintln!("a cut {told:.1} dB, not told {not_told:.1} dB");
    assert!(told > 45.0 && told > not_told + 6.0);
}

#[test]
fn a_cut_forgets_what_was_upscaled() {
    let Some(gpu) = gpu() else { return };
    let size = [320, 180];
    // Stripes, and what was dark is bright after the cut: neither is out of place among the others,
    // which is how the upscaler could tell by itself.
    let stripes = |before: bool| -> Vec<[f16; 4]> {
        pixels(size)
            .map(|[x, _]| {
                let bright = (x as u32 / 2).is_multiple_of(2) == before;
                let value = f16::from_f32(if bright { 0.8 } else { 0.1 });
                [value, value, value, f16::ONE]
            })
            .collect()
    };
    let after_a_cut = |reset| {
        let mut upscaler = FsrUpscaler::new(&gpu.device, size, size).unwrap();
        let color = gpu.texture(size, Rgba16Float);
        let depth = gpu.texture(size, R32Float);
        let motion = gpu.texture(size, Rg16Float);
        let output = gpu.texture(size, Rgba16Float);
        let count = (size[0] * size[1]) as usize;
        gpu.write(&depth, &vec![NEAR / 10.0; count]);
        gpu.write(&motion, &vec![[f16::ZERO; 2]; count]);
        for frame in 0..9 {
            gpu.write(&color, &stripes(frame < 8));
            let inputs = FsrUpscaleInputs {
                color: &color,
                depth: &depth,
                motion_vectors: &motion,
                output: &output,
                motion_vector_scale: [0.0; 2],
                jitter: [0.0; 2],
                sharpness: 0.0,
                delta_ms: 16.6,
                near: NEAR,
                far: 1000.0,
                fov_y: FOV,
                reset: frame == 0 || (frame == 8 && reset),
            };
            let encoder = gpu.device.create_command_encoder(&Default::default());
            let encoder = upscaler.record(encoder, &inputs).unwrap();
            gpu.queue.submit([encoder.finish()]);
        }
        let bytes = gpu.read(&output);
        let texels = bytemuck::cast_slice::<u8, [f16; 4]>(&bytes);
        psnr(
            texels.iter().map(|t| t[0].to_f32()),
            stripes(false).iter().map(|t| t[0].to_f32()),
        )
    };
    let (told, not_told) = (after_a_cut(true), after_a_cut(false));
    eprintln!("a cut {told:.1} dB, not told {not_told:.1} dB");
    assert!(told > not_told + 6.0);
}

#[test]
fn a_generator_holds_to_hudless() {
    let Some(gpu) = gpu() else { return };
    let size = [64, 64];
    let mut generator = FsrFrameGenerator::new(&gpu.device, size, size, true).unwrap();
    let color = gpu.texture(size, Rgba8Unorm);
    let depth = gpu.texture(size, R32Float);
    let motion = gpu.texture(size, Rg16Float);
    let output = gpu.texture(size, Rgba8Unorm);
    let encoder = gpu.device.create_command_encoder(&Default::default());
    let result = generator.record(
        encoder,
        &FsrGenerateInputs {
            color: &color,
            hudless: None,
            depth: &depth,
            motion_vectors: &motion,
            output: &output,
            motion_vector_scale: [1.0; 2],
            jitter: [0.0; 2],
            delta_ms: 16.6,
            near: NEAR,
            far: 1000.0,
            fov_y: FOV,
            camera_position: [0.0; 3],
            camera_axes: [[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]],
            frame_id: 0,
            reset: true,
            debug_view: false,
        },
    );
    assert!(result.is_err());
}

/// Upscales a still, finely detailed picture from jittered renderings of it and returns how close
/// the result comes, next to a plain bilinear blow-up of one rendering.
fn upscale(gpu: &Gpu, ratio: f32, jitter_sign: f32) -> (f32, f32) {
    let output_size = [640, 360];
    let render_size = output_size.map(|n| (n as f32 / ratio) as u32);
    // Sharp edges, finer than a rendered pixel.
    let detail = |u: f32, v: f32| -> f32 {
        let (x, y) = (u * 640.0, v * 360.0);
        let stripes = ((x * 0.9 + y * 0.35) * 0.55).sin() > 0.0;
        let rings = ((x - 320.0).hypot(y - 180.0) * 0.31).sin() > 0.0;
        if stripes ^ rings { 0.8 } else { 0.15 }
    };
    let mut upscaler = FsrUpscaler::new(&gpu.device, render_size, output_size).unwrap();
    let color = gpu.texture(render_size, Rgba16Float);
    let depth = gpu.texture(render_size, R32Float);
    let motion = gpu.texture(render_size, Rg16Float);
    let output = gpu.texture(output_size, Rgba16Float);
    let count = (render_size[0] * render_size[1]) as usize;
    gpu.write(&depth, &vec![NEAR / 10.0; count]);
    gpu.write(&motion, &vec![[f16::ZERO; 2]; count]);
    let phases = upscaler.jitter_phase_count();
    let render = |jitter: [f32; 2]| -> Vec<f32> {
        pixels(render_size)
            .map(|[x, y]| {
                detail(
                    (x - jitter[0]) / render_size[0] as f32,
                    (y - jitter[1]) / render_size[1] as f32,
                )
            })
            .collect()
    };
    for frame in 0..phases * 4 {
        // How far the jitter moves the picture.
        let jitter = bevy_framegen::jitter(frame, phases);
        let texels: Vec<[f16; 4]> = render(jitter)
            .into_iter()
            .map(|v| [v, v, v, 1.0].map(f16::from_f32))
            .collect();
        gpu.write(&color, &texels);
        let encoder = gpu.device.create_command_encoder(&Default::default());
        let encoder = upscaler
            .record(
                encoder,
                &FsrUpscaleInputs {
                    color: &color,
                    depth: &depth,
                    motion_vectors: &motion,
                    output: &output,
                    motion_vector_scale: render_size.map(|n| -(n as f32)),
                    jitter: jitter.map(|n| n * jitter_sign),
                    sharpness: 0.0,
                    delta_ms: 16.6,
                    near: NEAR,
                    far: 1000.0,
                    fov_y: FOV,
                    reset: frame == 0,
                },
            )
            .unwrap();
        gpu.queue.submit([encoder.finish()]);
    }
    let bytes = gpu.read(&output);
    let upscaled: Vec<f32> = bytemuck::cast_slice::<u8, [f16; 4]>(&bytes)
        .iter()
        .map(|t| t[0].to_f32())
        .collect();
    // The truth: every output pixel averaged over its area.
    let truth: Vec<f32> = pixels(output_size)
        .map(|[x, y]| {
            let n = 4;
            let mut sum = 0.0;
            for i in 0..n * n {
                let at = |i: i32| (i as f32 + 0.5) / n as f32 - 0.5;
                sum += detail((x + at(i % n)) / 640.0, (y + at(i / n)) / 360.0);
            }
            sum / (n * n) as f32
        })
        .collect();
    let single = render([0.0; 2]);
    let bilinear: Vec<f32> = pixels(output_size)
        .map(|[x, y]| {
            let at = |x: i32, y: i32| {
                let x = x.clamp(0, render_size[0] as i32 - 1) as u32;
                let y = y.clamp(0, render_size[1] as i32 - 1) as u32;
                single[(y * render_size[0] + x) as usize]
            };
            let (x, y) = (x / ratio - 0.5, y / ratio - 0.5);
            let (ix, iy) = (x.floor() as i32, y.floor() as i32);
            let (fx, fy) = (x - x.floor(), y - y.floor());
            let top = at(ix, iy) * (1.0 - fx) + at(ix + 1, iy) * fx;
            let bottom = at(ix, iy + 1) * (1.0 - fx) + at(ix + 1, iy + 1) * fx;
            top * (1.0 - fy) + bottom * fy
        })
        .collect();
    let gray = |v: &[f32]| -> Vec<u8> {
        v.iter()
            .flat_map(|v| [(v.clamp(0.0, 1.0) * 255.0) as u8; 4])
            .collect()
    };
    save("upscale_fsr", output_size, &gray(&upscaled));
    save("upscale_truth", output_size, &gray(&truth));
    save("upscale_bilinear", output_size, &gray(&bilinear));
    (
        psnr(upscaled, truth.iter().copied()),
        psnr(bilinear, truth.iter().copied()),
    )
}

#[test]
fn upscaling_recovers_detail_the_rendering_lacks() {
    let Some(gpu) = gpu() else { return };
    for ratio in [1.5, 2.0] {
        let (fsr, bilinear) = upscale(gpu, ratio, 1.0);
        let (wrong, _) = upscale(gpu, ratio, -1.0);
        eprintln!(
            "x{ratio}: FSR {fsr:.1} dB, bilinear {bilinear:.1} dB, jitter negated {wrong:.1} dB"
        );
        assert!(fsr > bilinear + 2.0, "no better than bilinear");
        assert!(fsr > wrong + 2.0, "the jitter's sign makes no difference");
    }
}

#[test]
fn what_the_device_cannot_do_is_an_error() {
    let Some(gpu) = gpu() else { return };
    // Wider than any texture.
    let size = [gpu.device.limits().max_texture_dimension_2d + 8, 64];
    assert!(FsrUpscaler::new(&gpu.device, [64, 64], size).is_err());
    assert!(FsrFrameGenerator::new(&gpu.device, [64, 64], size, false).is_err());
}
