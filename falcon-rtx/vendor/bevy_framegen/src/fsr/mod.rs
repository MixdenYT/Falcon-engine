//! AMD FSR 3.1: the temporal upscaler and frame interpolation.
//!
//! Both run as WGSL compute shaders through [sp-fidelity](https://crates.io/crates/sp-fidelity), a
//! Rust port of AMD's FidelityFX SDK 1.1.4. Nothing is linked or loaded at run time, so they work
//! on every GPU and on both Vulkan and DirectX 12 — given the [`required_features`].
//!
//! The types here only know wgpu. [`crate::upscaling`] and [`crate::frame_generation`] drive them
//! from Bevy cameras; another renderer can use them directly. Their inputs may gain fields in any
//! release that is not a patch.

#[cfg(feature = "fsr4")]
mod amd;
mod backend;
mod frame_generation;
mod upscaler;

pub use frame_generation::{FsrFrameGenerator, FsrGenerateInputs};
pub use upscaler::{FsrUpscaleInputs, FsrUpscaler};

use std::cell::RefCell;
use std::rc::Rc;

use sp_fidelity::error::FfxErrorCode;
use sp_fidelity::interface::FfxInterfaceRef;

use crate::FrameGenError;
use backend::FfxWgpuBackend;

/// The wgpu features FSR needs.
///
/// With Bevy's default `WgpuSettings` every feature the adapter has is enabled, so this comes down
/// to the hardware and, on DirectX 12, to the shader compiler: subgroups need DXC (Bevy's
/// `statically-linked-dxc` feature or a `dxcompiler.dll`), FXC cannot compile them.
pub fn required_features() -> wgpu::Features {
    use wgpu::Features as F;
    // Wave operations; typed storage beyond WebGPU's core formats; `InterlockedMin` on a texture;
    // the Lanczos lookup table; linear sampling of 32-bit floats.
    F::SUBGROUP
        | F::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
        | F::TEXTURE_ATOMIC
        | F::TEXTURE_FORMAT_16BIT_NORM
        | F::FLOAT32_FILTERABLE
}

/// A backend and everything that holds an `Rc` to it, allowed to move between threads as one.
struct Isolated<T>(T);

// SAFETY: sp-fidelity shares its backend through `Rc<RefCell<…>>`, which is the only reason its
// contexts are not `Send`; what the `Rc` points to are wgpu handles and plain data. A `T` put in
// here owns *every* clone of its `Rc`s — they are created in the constructor that fills it, stored
// in its private fields and never handed out — so moving it moves all of them together, and the
// non-atomic counts are only ever touched by the thread that has the value. No `Sync`: sharing it
// takes a `Mutex`.
unsafe impl<T> Send for Isolated<T> {}

type Backend = Rc<RefCell<FfxWgpuBackend>>;

/// A backend of its own for one effect.
fn new_backend(device: &wgpu::Device) -> (Backend, FfxInterfaceRef) {
    backend::ffx_get_interface_wgpu(device)
}

fn ffx(what: &'static str) -> impl Fn(FfxErrorCode) -> FrameGenError {
    move |code| FrameGenError::Fsr {
        what,
        message: format!("error {:#010x}", code as u32),
    }
}

/// Creates something on `device`, which may not be able to.
fn create<T>(
    device: &wgpu::Device,
    what: &'static str,
    create: impl FnOnce() -> Result<T, FrameGenError>,
) -> Result<T, FrameGenError> {
    use wgpu::ErrorFilter::{Internal, OutOfMemory, Validation};
    let mut scopes =
        [Validation, OutOfMemory, Internal].map(|filter| device.push_error_scope(filter));
    // The last one pushed has to be the first one popped, also if this panics.
    scopes.reverse();
    let created = create();
    let mut error = None;
    for scope in scopes {
        error = backend::resolved(scope.pop()).or(error);
    }
    match error {
        // What went wrong first says more than what came of it.
        Some(error) => Err(FrameGenError::Fsr {
            what,
            message: error.to_string(),
        }),
        None => created,
    }
}

/// The error that stopped the jobs recorded since the last call, which dispatching does not report.
fn check_jobs(backend: &Backend, what: &'static str) -> Result<(), FrameGenError> {
    match backend.borrow_mut().take_job_error() {
        None => Ok(()),
        Some(error) => Err(FrameGenError::Fsr {
            what,
            message: error.message,
        }),
    }
}

/// Fails if `device` lacks one of the [`required_features`].
fn check_features(device: &wgpu::Device) -> Result<(), FrameGenError> {
    let missing = required_features() - device.features();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(FrameGenError::MissingFeatures(missing))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::textures::{storage_texture, test_gpu_with};
    use wgpu::TextureFormat::{R32Float, Rg16Float, Rgba8Unorm, Rgba16Float};

    #[test]
    fn a_lost_device_is_no_panic() {
        let Some((_, device, _queue)) = test_gpu_with(wgpu::Backends::PRIMARY, required_features())
        else {
            return;
        };
        // What else goes wrong is not the point.
        device.on_uncaptured_error(std::sync::Arc::new(|_| {}));
        let size = [64, 64];
        let texture = |format| storage_texture(&device, "test", size, format);
        let (color, output) = (texture(Rgba16Float), texture(Rgba16Float));
        let (depth, motion_vectors) = (texture(R32Float), texture(Rg16Float));
        let mut upscaler = FsrUpscaler::new(&device, size, size).unwrap();
        device.destroy();
        let inputs = FsrUpscaleInputs {
            color: &color,
            depth: &depth,
            motion_vectors: &motion_vectors,
            output: &output,
            motion_vector_scale: [1.0; 2],
            jitter: [0.0; 2],
            sharpness: 0.0,
            delta_ms: 16.6,
            near: 0.1,
            far: 1000.0,
            fov_y: 1.0,
            reset: true,
        };
        let encoder = device.create_command_encoder(&Default::default());
        // wgpu does not tell all of them that the device is gone.
        let _ = upscaler.record(encoder, &inputs);
        let _ = FsrUpscaler::new(&device, size, size);
        let _ = FsrFrameGenerator::new(&device, size, size, false);
    }

    #[test]
    fn nothing_is_compiled_while_frames_are_recorded() {
        let Some((_, device, queue)) = test_gpu_with(wgpu::Backends::PRIMARY, required_features())
        else {
            return;
        };
        let size = [128, 128];
        let texture = |format| storage_texture(&device, "test", size, format);
        let (color, output) = (texture(Rgba8Unorm), texture(Rgba8Unorm));
        let (depth, motion_vectors) = (texture(R32Float), texture(Rg16Float));
        let mut generator = FsrFrameGenerator::new(&device, size, size, false).unwrap();
        let before = generator.compiled();
        for frame in 0..4 {
            let inputs = FsrGenerateInputs {
                color: &color,
                hudless: None,
                depth: &depth,
                motion_vectors: &motion_vectors,
                output: &output,
                motion_vector_scale: [1.0; 2],
                jitter: [0.0; 2],
                delta_ms: 16.6,
                near: 0.1,
                far: 1000.0,
                fov_y: 1.0,
                camera_position: [0.0; 3],
                camera_axes: [[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]],
                frame_id: frame,
                reset: frame == 0,
                debug_view: frame == 3,
            };
            let encoder = device.create_command_encoder(&Default::default());
            let encoder = generator.record(encoder, &inputs).unwrap();
            queue.submit([encoder.finish()]);
        }
        assert_eq!(generator.compiled(), before);

        let (color, output) = (texture(Rgba16Float), texture(Rgba16Float));
        let mut upscaler = FsrUpscaler::new(&device, size, size).unwrap();
        let before = upscaler.compiled();
        for frame in 0..3 {
            let inputs = FsrUpscaleInputs {
                color: &color,
                depth: &depth,
                motion_vectors: &motion_vectors,
                output: &output,
                motion_vector_scale: [1.0; 2],
                jitter: [0.0; 2],
                sharpness: if frame == 2 { 0.5 } else { 0.0 },
                delta_ms: 16.6,
                near: 0.1,
                far: 1000.0,
                fov_y: 1.0,
                reset: frame == 0,
            };
            let encoder = device.create_command_encoder(&Default::default());
            let encoder = upscaler.record(encoder, &inputs).unwrap();
            queue.submit([encoder.finish()]);
        }
        assert_eq!(upscaler.compiled(), before);
    }
}
