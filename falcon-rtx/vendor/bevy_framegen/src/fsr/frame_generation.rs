//! FSR 3.1 frame generation: optical flow and frame interpolation.

use sp_fidelity::frameinterpolation::*;
use sp_fidelity::interface::FfxInterfaceRef;
use sp_fidelity::opticalflow::*;
use sp_fidelity::types::*;

use super::upscaler::{coords, dimensions};
use super::{Backend, Isolated, check_features, check_jobs, create, ffx, new_backend};
use crate::FrameGenError;
use crate::textures::{storage_texture, texture_size};

/// What [`FsrFrameGenerator::record`] reads and writes for one rendered frame.
///
/// Depth and motion vectors are exactly the render resolution large; the colour textures are the
/// output resolution, `Rgba8Unorm` and hold *display-encoded* (sRGB) values, as presented.
#[derive(Clone, Copy, Debug)]
pub struct FsrGenerateInputs<'a> {
    /// The frame as it is going to be presented, user interface included.
    pub color: &'a wgpu::Texture,
    /// The same frame without the user interface: lets the generator keep the interface still
    /// instead of moving it with what is behind.
    pub hudless: Option<&'a wgpu::Texture>,
    /// Reversed-Z depth with an infinite far plane. `R32Float`.
    pub depth: &'a wgpu::Texture,
    /// Where each pixel came from, without jitter. `Rg16Float`.
    pub motion_vectors: &'a wgpu::Texture,
    /// The frame half way between the last one and this one. `Rgba8Unorm` with `STORAGE_BINDING`.
    pub output: &'a wgpu::Texture,
    /// Scales `motion_vectors` to pixels of the render resolution, current to previous frame.
    pub motion_vector_scale: [f32; 2],
    /// How far jitter moved the picture, in pixels of the render resolution.
    pub jitter: [f32; 2],
    /// Milliseconds since the last frame.
    pub delta_ms: f32,
    /// Distance of the near plane.
    pub near: f32,
    /// Distance of the far plane, or of anything far away.
    pub far: f32,
    /// Vertical field of view in radians.
    pub fov_y: f32,
    /// The camera's position in world space.
    pub camera_position: [f32; 3],
    /// The camera's unit up, right and forward axes in world space.
    pub camera_axes: [[f32; 3]; 3],
    /// Counts up by one with every frame, also while nothing is generated.
    pub frame_id: u64,
    /// The last frame has nothing to do with this one: after a camera cut. `output` is then a copy
    /// of this frame.
    pub reset: bool,
    /// Draw the interpolation's inner workings instead of the frame.
    pub debug_view: bool,
}

/// An FSR 3.1 frame generator for one window at one pair of resolutions.
pub struct FsrFrameGenerator {
    inner: std::sync::Mutex<Isolated<Inner>>,
    render_size: [u32; 2],
    output_size: [u32; 2],
    hudless: bool,
}

struct Inner {
    backend: Backend,
    optical_flow: FfxOpticalflowContext,
    interpolation: FfxFrameInterpolationContext,
    flow_vectors: wgpu::Texture,
    scene_change: wgpu::Texture,
    dilated_depth: wgpu::Texture,
    dilated_motion_vectors: wgpu::Texture,
    reconstructed_previous_depth: wgpu::Texture,
}

impl std::fmt::Debug for FsrFrameGenerator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FsrFrameGenerator")
            .field("render_size", &self.render_size)
            .field("output_size", &self.output_size)
            .field("hudless", &self.hudless)
            .finish_non_exhaustive()
    }
}

impl FsrFrameGenerator {
    /// Compiles the pipelines and allocates the history for frames rendered at `render_size` and
    /// presented at `output_size`.
    ///
    /// `hudless` says whether [`FsrGenerateInputs::hudless`] is going to be given; it has to be the
    /// same for every frame, or the generator would compare one kind of picture with the other.
    pub fn new(
        device: &wgpu::Device,
        render_size: [u32; 2],
        output_size: [u32; 2],
        hudless: bool,
    ) -> Result<Self, FrameGenError> {
        check_features(device)?;
        create(device, "creating the frame generator", || {
            let (backend, interface) = new_backend(device);
            // Before there is anything to set up: that would go to the encoder that is thrown away.
            compile_late_pipelines(device, &backend, &interface)?;
            let mut optical_flow = FfxOpticalflowContext::default();
            ffx_opticalflow_context_create(
                &mut optical_flow,
                &FfxOpticalflowContextDescription {
                    backend_interface: interface.clone(),
                    flags: 0,
                    resolution: dimensions(output_size),
                },
            )
            .map_err(ffx("creating the optical flow"))?;
            let interpolation = interpolation(&interface, render_size, output_size)?;
            use wgpu::TextureFormat::*;
            backend
                .borrow_mut()
                .warm_up(
                    Rgba8Unorm,
                    &[R32Float, R32Uint, R8Uint],
                    &[R32Uint, Rg16Sint],
                )
                .map_err(ffx("compiling the output's pipelines"))?;
            let shared = |label, format| storage_texture(device, label, render_size, format);
            let flow_size = output_size.map(|n| n.div_ceil(8));
            Ok(Self {
                inner: std::sync::Mutex::new(Isolated(Inner {
                    backend,
                    optical_flow,
                    interpolation,
                    flow_vectors: storage_texture(device, "fsr_optical_flow", flow_size, Rg16Sint),
                    scene_change: storage_texture(device, "fsr_scene_change", [3, 1], R32Uint),
                    dilated_depth: shared("fsr_dilated_depth", R32Float),
                    dilated_motion_vectors: shared("fsr_dilated_motion_vectors", Rg16Float),
                    reconstructed_previous_depth: shared(
                        "fsr_reconstructed_previous_depth",
                        R32Uint,
                    ),
                })),
                render_size,
                output_size,
                hudless,
            })
        })
    }

    /// The resolution depth and motion vectors have.
    pub fn render_size(&self) -> [u32; 2] {
        self.render_size
    }

    /// The resolution of the frames.
    pub fn output_size(&self) -> [u32; 2] {
        self.output_size
    }

    /// Whether it was made for frames with [`FsrGenerateInputs::hudless`].
    pub fn hudless(&self) -> bool {
        self.hudless
    }

    #[cfg(test)]
    pub(super) fn compiled(&mut self) -> [Vec<String>; 3] {
        self.inner.get_mut().unwrap().0.backend.borrow().compiled()
    }

    /// Records one frame into `encoder` and returns it.
    pub fn record(
        &mut self,
        encoder: wgpu::CommandEncoder,
        inputs: &FsrGenerateInputs,
    ) -> Result<wgpu::CommandEncoder, FrameGenError> {
        if inputs.hudless.is_some() != self.hudless {
            return Err(FrameGenError::Fsr {
                what: "generating a frame",
                message: "hudless is given or left out, against what the generator was made for"
                    .into(),
            });
        }
        let inner = &mut self.inner.get_mut().unwrap_or_else(|e| e.into_inner()).0;
        let command_list = inner
            .backend
            .borrow_mut()
            .ffx_get_command_list_wgpu(encoder);
        let dispatched = dispatch(inner, command_list, self.render_size, inputs);
        // The encoder has to come back out whatever happened.
        let encoder = inner
            .backend
            .borrow_mut()
            .ffx_take_command_list_wgpu(command_list)
            .expect("the encoder put in above");
        dispatched?;
        check_jobs(&inner.backend, "generating a frame")?;
        Ok(encoder)
    }
}

fn interpolation(
    interface: &FfxInterfaceRef,
    render_size: [u32; 2],
    output_size: [u32; 2],
) -> Result<FfxFrameInterpolationContext, FrameGenError> {
    let mut context = FfxFrameInterpolationContext::default();
    ffx_frame_interpolation_context_create(
        &mut context,
        &FfxFrameInterpolationContextDescription {
            flags: FFX_FRAMEINTERPOLATION_ENABLE_DEPTH_INVERTED
                | FFX_FRAMEINTERPOLATION_ENABLE_DEPTH_INFINITE,
            max_render_size: dimensions(render_size),
            display_size: dimensions(output_size),
            back_buffer_format: FfxSurfaceFormat::R8G8B8A8Unorm,
            previous_interpolation_source_format: FfxSurfaceFormat::R8G8B8A8Unorm,
            backend_interface: interface.clone(),
        },
    )
    .map_err(ffx("creating the frame interpolation"))?;
    Ok(context)
}

/// Compiles the pipelines sp-fidelity does not need before the first frame, which is too late: it is
/// recorded by the renderer. They are those of a context that is prepared for a frame and thrown
/// away; the backend keeps them for the next.
fn compile_late_pipelines(
    device: &wgpu::Device,
    backend: &Backend,
    interface: &FfxInterfaceRef,
) -> Result<(), FrameGenError> {
    use wgpu::TextureFormat::*;
    let size = [64, 64];
    let mut context = interpolation(interface, size, size)?;
    let resource = |label, format| {
        let texture = storage_texture(device, label, size, format);
        let state = FFX_RESOURCE_STATE_COMPUTE_READ;
        backend
            .borrow_mut()
            .ffx_get_resource_wgpu(&texture, label, state)
    };
    let (depth, motion_vectors) = (resource("depth", R32Float), resource("motion", Rg16Float));
    let dilated_depth = resource("dilated depth", R32Float);
    let dilated_motion_vectors = resource("dilated motion", Rg16Float);
    let reconstructed_prev_depth = resource("reconstructed previous depth", R32Uint);
    let encoder = device.create_command_encoder(&Default::default());
    let command_list = backend.borrow_mut().ffx_get_command_list_wgpu(encoder);
    let prepared = ffx_frame_interpolation_prepare(
        &mut context,
        &FfxFrameInterpolationPrepareDescription {
            command_list,
            render_size: dimensions(size),
            motion_vector_scale: coords([1.0; 2]),
            frame_time_delta: 16.6,
            camera_near: 0.1,
            camera_far: 1000.0,
            view_space_to_meters_factor: 1.0,
            camera_fov_angle_vertical: 1.0,
            depth,
            motion_vectors,
            dilated_depth,
            dilated_motion_vectors,
            reconstructed_prev_depth,
            camera_up: [0.0, 1.0, 0.0],
            camera_right: [1.0, 0.0, 0.0],
            camera_forward: [0.0, 0.0, -1.0],
            ..Default::default()
        },
    )
    .map_err(ffx("compiling pipelines"));
    // Nothing of it goes to the GPU.
    drop(
        backend
            .borrow_mut()
            .ffx_take_command_list_wgpu(command_list),
    );
    backend.borrow_mut().keep_pipelines(true);
    let destroyed = ffx_frame_interpolation_context_destroy(&mut context);
    backend.borrow_mut().keep_pipelines(false);
    prepared?;
    destroyed.map_err(ffx("compiling pipelines"))?;
    check_jobs(backend, "compiling pipelines")
}

fn dispatch(
    inner: &mut Inner,
    command_list: FfxCommandList,
    render_size: [u32; 2],
    inputs: &FsrGenerateInputs,
) -> Result<(), FrameGenError> {
    let mut backend = inner.backend.borrow_mut();
    let mut resource = |texture: &wgpu::Texture, name| {
        backend.ffx_get_resource_wgpu(texture, name, FFX_RESOURCE_STATE_COMPUTE_READ)
    };
    let color = resource(inputs.color, "color");
    let hudless = inputs
        .hudless
        .map_or_else(FfxResource::default, |texture| resource(texture, "hudless"));
    let depth = resource(inputs.depth, "depth");
    let motion_vectors = resource(inputs.motion_vectors, "motion vectors");
    let output = resource(inputs.output, "output");
    let flow_vectors = resource(&inner.flow_vectors, "optical flow");
    let scene_change = resource(&inner.scene_change, "scene change");
    let dilated_depth = resource(&inner.dilated_depth, "dilated depth");
    let dilated_motion_vectors = resource(&inner.dilated_motion_vectors, "dilated motion");
    let reconstructed_prev_depth = resource(
        &inner.reconstructed_previous_depth,
        "reconstructed previous depth",
    );
    drop(backend);

    let render = dimensions(render_size);
    let [width, height] = texture_size(inputs.color);
    let [camera_up, camera_right, camera_forward] = inputs.camera_axes;
    ffx_frame_interpolation_prepare(
        &mut inner.interpolation,
        &FfxFrameInterpolationPrepareDescription {
            command_list,
            render_size: render,
            jitter_offset: coords(inputs.jitter),
            motion_vector_scale: coords(inputs.motion_vector_scale),
            frame_time_delta: inputs.delta_ms,
            camera_near: inputs.near,
            camera_far: inputs.far,
            view_space_to_meters_factor: 1.0,
            camera_fov_angle_vertical: inputs.fov_y,
            depth,
            motion_vectors,
            frame_id: inputs.frame_id,
            dilated_depth: dilated_depth.clone(),
            dilated_motion_vectors: dilated_motion_vectors.clone(),
            reconstructed_prev_depth: reconstructed_prev_depth.clone(),
            camera_position: inputs.camera_position,
            camera_up,
            camera_right,
            camera_forward,
            ..Default::default()
        },
    )
    .map_err(ffx("preparing a frame"))?;
    ffx_opticalflow_context_dispatch(
        &mut inner.optical_flow,
        &FfxOpticalflowDispatchDescription {
            command_list,
            color: if inputs.hudless.is_some() {
                hudless.clone()
            } else {
                color.clone()
            },
            optical_flow_vector: flow_vectors.clone(),
            optical_flow_scd: scene_change.clone(),
            reset: inputs.reset,
            backbuffer_transfer_function: FfxBackbufferTransferFunction::Srgb as i32,
            min_max_luminance: coords([0.0, 200.0]),
        },
    )
    .map_err(ffx("estimating the optical flow"))?;
    ffx_frame_interpolation_dispatch(
        &mut inner.interpolation,
        &FfxFrameInterpolationDispatchDescription {
            flags: if inputs.debug_view {
                FFX_FRAMEINTERPOLATION_DISPATCH_DRAW_DEBUG_VIEW
            } else {
                0
            },
            command_list,
            display_size: dimensions([width, height]),
            render_size: render,
            current_back_buffer: color,
            current_back_buffer_hud_less: hudless,
            output,
            interpolation_rect: FfxRect2D {
                left: 0,
                top: 0,
                width: width as i32,
                height: height as i32,
            },
            optical_flow_vector: flow_vectors,
            optical_flow_scene_change_detection: scene_change,
            optical_flow_scale: coords([1.0 / width as f32, 1.0 / height as f32]),
            optical_flow_block_size: 8,
            camera_near: inputs.near,
            camera_far: inputs.far,
            camera_fov_angle_vertical: inputs.fov_y,
            view_space_to_meters_factor: 1.0,
            frame_time_delta: inputs.delta_ms,
            reset: inputs.reset,
            back_buffer_transfer_function: FfxBackbufferTransferFunction::Srgb,
            min_max_luminance: [0.0, 200.0],
            frame_id: inputs.frame_id,
            dilated_depth,
            dilated_motion_vectors,
            reconstructed_prev_depth,
            ..Default::default()
        },
    )
    .map_err(ffx("interpolating a frame"))
}
