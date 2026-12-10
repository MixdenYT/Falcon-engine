//! FSR 3.1 temporal upscaling.

use sp_fidelity::fsr3upscaler::*;
use sp_fidelity::types::*;

use super::{Backend, Isolated, check_features, check_jobs, create, ffx, new_backend};
use crate::FrameGenError;
use crate::textures::{storage_texture, texture_size};

/// What [`FsrUpscaler::record`] reads and writes for one frame.
///
/// The inputs are exactly the render resolution large and hold the frame in full — an engine that
/// renders into the corner of a larger target copies it out first.
#[derive(Clone, Copy, Debug)]
pub struct FsrUpscaleInputs<'a> {
    /// The frame, scene-linear, before tonemapping. `Rgba16Float`.
    pub color: &'a wgpu::Texture,
    /// Reversed-Z depth with an infinite far plane. `R32Float`.
    pub depth: &'a wgpu::Texture,
    /// Where each pixel came from, without jitter. `Rg16Float`.
    pub motion_vectors: &'a wgpu::Texture,
    /// The upscaled frame. `Rgba16Float` with `STORAGE_BINDING`, the output resolution large.
    pub output: &'a wgpu::Texture,
    /// Scales `motion_vectors` to pixels of the render resolution, current to previous frame.
    pub motion_vector_scale: [f32; 2],
    /// How far the jitter moved the picture, in pixels of the render resolution.
    pub jitter: [f32; 2],
    /// Strength of the sharpening pass, 0 to 1; 0 leaves it out.
    pub sharpness: f32,
    /// Milliseconds since the last frame.
    pub delta_ms: f32,
    /// Distance of the near plane.
    pub near: f32,
    /// Distance of the far plane, or of anything far away.
    pub far: f32,
    /// Vertical field of view in radians.
    pub fov_y: f32,
    /// Forget the frames before this one: after a camera cut.
    pub reset: bool,
}

/// An FSR 3.1 upscaler for one view at one pair of resolutions.
pub struct FsrUpscaler {
    // Behind a mutex for the `Sync` a Bevy component needs; never contended.
    inner: std::sync::Mutex<Engine>,
    render_size: [u32; 2],
    output_size: [u32; 2],
}

/// Who upscales: the WGSL port of FSR 3.1, or AMD's libraries (FSR 4 where the GPU has it).
enum Engine {
    Wgsl(Isolated<Inner>),
    #[cfg(feature = "fsr4")]
    Amd(super::amd::AmdUpscaler),
}

struct Inner {
    backend: Backend,
    context: FfxFsr3UpscalerContext,
    dilated_depth: wgpu::Texture,
    dilated_motion_vectors: wgpu::Texture,
    reconstructed_previous_depth: wgpu::Texture,
}

impl std::fmt::Debug for FsrUpscaler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FsrUpscaler")
            .field("render_size", &self.render_size)
            .field("output_size", &self.output_size)
            .finish_non_exhaustive()
    }
}

impl FsrUpscaler {
    /// Compiles the pipelines and allocates the history for upscaling `render_size` to
    /// `output_size` (equal sizes give anti-aliasing alone).
    pub fn new(
        device: &wgpu::Device,
        render_size: [u32; 2],
        output_size: [u32; 2],
    ) -> Result<Self, FrameGenError> {
        #[cfg(feature = "fsr4")]
        if let Some(amd) = super::amd::AmdUpscaler::new(device, render_size, output_size) {
            return Ok(Self { inner: std::sync::Mutex::new(Engine::Amd(amd)), render_size, output_size });
        }
        check_features(device)?;
        create(device, "creating the upscaler", || {
            let (backend, interface) = new_backend(device);
            let mut context = FfxFsr3UpscalerContext::default();
            ffx_fsr3_upscaler_context_create(
                &mut context,
                &FfxFsr3UpscalerContextDescription {
                    flags: FFX_FSR3UPSCALER_ENABLE_HIGH_DYNAMIC_RANGE
                        | FFX_FSR3UPSCALER_ENABLE_DEPTH_INVERTED
                        | FFX_FSR3UPSCALER_ENABLE_DEPTH_INFINITE
                        | FFX_FSR3UPSCALER_ENABLE_AUTO_EXPOSURE,
                    max_render_size: dimensions(render_size),
                    max_upscale_size: dimensions(output_size),
                    fp_message: None,
                    backend_interface: interface,
                },
            )
            .map_err(ffx("creating the upscaler"))?;
            use wgpu::TextureFormat::*;
            backend
                .borrow_mut()
                .warm_up(
                    Rgba16Float,
                    &[R16Float, R32Uint, R8Unorm, Rgba16Float, Rgba32Float],
                    &[],
                )
                .map_err(ffx("compiling pipelines"))?;
            let shared = |label, format| storage_texture(device, label, render_size, format);
            Ok(Self {
                inner: std::sync::Mutex::new(Engine::Wgsl(Isolated(Inner {
                    backend,
                    context,
                    dilated_depth: shared("fsr_dilated_depth", R32Float),
                    dilated_motion_vectors: shared("fsr_dilated_motion_vectors", Rg16Float),
                    reconstructed_previous_depth: shared(
                        "fsr_reconstructed_previous_depth",
                        R32Uint,
                    ),
                }))),
                render_size,
                output_size,
            })
        })
    }

    /// The resolution it upscales from.
    pub fn render_size(&self) -> [u32; 2] {
        self.render_size
    }

    /// The resolution it upscales to.
    pub fn output_size(&self) -> [u32; 2] {
        self.output_size
    }

    /// How many frames FSR's jitter sequence takes to repeat.
    pub fn jitter_phase_count(&self) -> u32 {
        let [render, output] = [self.render_size[0], self.output_size[0]];
        ffx_fsr3_upscaler_get_jitter_phase_count(render as i32, output as i32).max(1) as u32
    }

    #[cfg(test)]
    pub(super) fn compiled(&mut self) -> [Vec<String>; 3] {
        match self.inner.get_mut().unwrap() {
            Engine::Wgsl(inner) => inner.0.backend.borrow().compiled(),
            #[cfg(feature = "fsr4")]
            Engine::Amd(_) => Default::default(),
        }
    }

    /// Records one frame into `encoder` and returns it.
    pub fn record(
        &mut self,
        encoder: wgpu::CommandEncoder,
        inputs: &FsrUpscaleInputs,
    ) -> Result<wgpu::CommandEncoder, FrameGenError> {
        let inner = match self.inner.get_mut().unwrap_or_else(|e| e.into_inner()) {
            Engine::Wgsl(inner) => &mut inner.0,
            #[cfg(feature = "fsr4")]
            Engine::Amd(amd) => return amd.record(encoder, inputs, self.render_size),
        };
        let mut backend = inner.backend.borrow_mut();
        let command_list = backend.ffx_get_command_list_wgpu(encoder);
        let mut resource = |texture: &wgpu::Texture, name| {
            backend.ffx_get_resource_wgpu(texture, name, FFX_RESOURCE_STATE_COMPUTE_READ)
        };
        let [width, height] = texture_size(inputs.output);
        let description = FfxFsr3UpscalerDispatchDescription {
            command_list,
            color: resource(inputs.color, "color"),
            depth: resource(inputs.depth, "depth"),
            motion_vectors: resource(inputs.motion_vectors, "motion vectors"),
            dilated_depth: resource(&inner.dilated_depth, "dilated depth"),
            dilated_motion_vectors: resource(&inner.dilated_motion_vectors, "dilated motion"),
            reconstructed_prev_nearest_depth: resource(
                &inner.reconstructed_previous_depth,
                "reconstructed previous depth",
            ),
            output: resource(inputs.output, "output"),
            jitter_offset: coords(inputs.jitter),
            motion_vector_scale: coords(inputs.motion_vector_scale),
            render_size: dimensions(self.render_size),
            upscale_size: dimensions([width, height]),
            enable_sharpening: inputs.sharpness > 0.0,
            sharpness: inputs.sharpness.clamp(0.0, 1.0),
            frame_time_delta: inputs.delta_ms,
            pre_exposure: 1.0,
            reset: inputs.reset,
            camera_near: inputs.near,
            camera_far: inputs.far,
            camera_fov_angle_vertical: inputs.fov_y,
            view_space_to_meters_factor: 1.0,
            ..Default::default()
        };
        drop(backend);
        let dispatched = ffx_fsr3_upscaler_context_dispatch(&mut inner.context, &description);
        // The encoder has to come back out whatever happened.
        let encoder = inner
            .backend
            .borrow_mut()
            .ffx_take_command_list_wgpu(command_list)
            .expect("the encoder put in above");
        dispatched.map_err(ffx("upscaling"))?;
        check_jobs(&inner.backend, "upscaling")?;
        Ok(encoder)
    }
}

pub(super) fn dimensions([width, height]: [u32; 2]) -> FfxDimensions2D {
    FfxDimensions2D { width, height }
}

pub(super) fn coords([x, y]: [f32; 2]) -> FfxFloatCoords2D {
    FfxFloatCoords2D { x, y }
}
