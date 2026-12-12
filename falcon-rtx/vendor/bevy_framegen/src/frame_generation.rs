//! Frames between the rendered ones.

use std::sync::Mutex;
use std::sync::atomic::Ordering;

use bevy::core_pipeline::blit::{BlitPipeline, BlitPipelineKey};
use bevy::core_pipeline::prepass::{DepthPrepass, MotionVectorPrepass};
use bevy::log::{error, warn_once};
use bevy::prelude::*;
use bevy::render::camera::{ExtractedCamera, TemporalJitter};
use bevy::render::render_resource::{
    CachedRenderPipelineId, PipelineCache, SpecializedRenderPipelines,
};
use bevy::render::renderer::{RenderContext, RenderDevice, RenderQueue, ViewQuery};
use bevy::render::sync_world::MainEntity;
use bevy::render::view::{ExtractedView, Msaa, ResolvedCompositingSpace, ViewTarget};

use crate::FrameGenError;
use crate::building::Building;
use crate::camera::{CameraFrame, ResizeGate, motion_vector_scale};
use crate::inputs::ViewInputs;
use crate::present::{
    FRAME_VIEW_FORMAT, Frame, SharedCounters, WindowCloses, WindowPresenter, abandon, is_window,
};
use crate::technique::{ActiveTechnique, Technique};

/// Presents more frames than are rendered, by generating the ones in between.
///
/// On a perspective `Camera3d` with [`Msaa::Off`] that covers a
/// window; one camera per window. While the component is there, the window is presented by this
/// crate instead of Bevy. Without a technique that runs here
/// ([`FrameGenSupport`](crate::FrameGenSupport)) nothing changes.
///
/// Generated frames make motion smoother, not input faster: a rendered frame is held back by half a
/// frame so that the generated one can go first. It pays off from about 50 rendered frames a second;
/// below, the picture between two frames is guessed over too long a way.
#[derive(Component, Reflect, Clone, Copy, Debug, PartialEq)]
#[reflect(Component, Default, Clone, PartialEq)]
#[require(DepthPrepass, MotionVectorPrepass)]
pub struct FrameGeneration {
    /// What does it.
    pub technique: Technique,
    /// Presented frames for each rendered one: 2 generates one in between. More than
    /// [`FrameGenSupport::max_multiplier`](crate::FrameGenSupport::max_multiplier) is clamped to it;
    /// FSR does 2. 1 generates nothing, but keeps the window.
    pub multiplier: u32,
    /// Keep the user interface (Bevy UI, or anything else drawn after post-processing) still
    /// instead of moving it with the picture behind it. Costs a copy of the frame.
    pub protect_ui: bool,
    /// The frame has nothing to do with the one before: set it on a camera cut, it goes back to
    /// `false` by itself.
    pub reset: bool,
    /// Something to look at while debugging.
    pub debug: FrameGenerationDebug,
}

impl Default for FrameGeneration {
    fn default() -> Self {
        Self {
            technique: Technique::Auto,
            multiplier: 2,
            protect_ui: true,
            reset: false,
            debug: FrameGenerationDebug::Off,
        }
    }
}

/// What [`FrameGeneration`] shows for debugging.
#[derive(Reflect, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum FrameGenerationDebug {
    /// Nothing special.
    #[default]
    Off,
    /// Only the generated frames, which makes their artefacts visible.
    OnlyGenerated,
    /// The inner workings of the interpolation instead of the generated frames. FSR only.
    Internals,
}

/// How many frames were presented since the app started. In the main world.
///
/// Counted when a frame is handed to the window system, by the thread that does it.
#[derive(Resource, Clone, Default)]
pub struct FrameGenerationStats(pub(crate) SharedCounters);

impl FrameGenerationStats {
    /// Rendered frames.
    pub fn rendered(&self) -> u64 {
        self.0.0.rendered.load(Ordering::Relaxed)
    }

    /// Generated frames.
    pub fn generated(&self) -> u64 {
        self.0.0.generated.load(Ordering::Relaxed)
    }
}

/// [`FrameGeneration`] in the render world, with the technique decided.
#[derive(Component, Clone, Copy, Debug, PartialEq)]
pub(crate) struct ExtractedFrameGeneration {
    /// The window, of the main world, that the camera renders to.
    pub window: Option<Entity>,
    pub technique: ActiveTechnique,
    pub multiplier: u32,
    pub protect_ui: bool,
    pub reset: bool,
    pub debug: FrameGenerationDebug,
}

impl ExtractedFrameGeneration {
    pub fn generated_frames(&self) -> usize {
        self.multiplier.saturating_sub(1) as usize
    }
}

/// The frame of a view before the user interface is drawn over it.
#[derive(Component)]
pub(crate) struct HudlessFrame {
    frame: Frame,
    size: UVec2,
    pipeline: CachedRenderPipelineId,
    key: BlitPipelineKey,
    /// It holds the frame that is being rendered.
    captured: std::sync::atomic::AtomicBool,
}

/// Keeps a [`HudlessFrame`] for every view that protects its user interface.
pub(crate) fn prepare_hudless(
    mut commands: Commands,
    device: Res<RenderDevice>,
    mut cache: ResMut<PipelineCache>,
    blit: Res<BlitPipeline>,
    mut pipelines: ResMut<SpecializedRenderPipelines<BlitPipeline>>,
    views: Query<(
        Entity,
        &ExtractedFrameGeneration,
        &ExtractedCamera,
        &ViewTarget,
        Option<&ResolvedCompositingSpace>,
        Option<&HudlessFrame>,
    )>,
) {
    for (entity, generation, camera, target, space, hudless) in &views {
        let size = camera.physical_target_size.unwrap_or_default();
        // Anything else and the window was not taken over, so nothing is generated either.
        let target_format = target
            .out_texture_view_format()
            .filter(|format| *format == FRAME_VIEW_FORMAT);
        let (true, Some(target_format)) = (
            generation.protect_ui && size.min_element() > 0,
            target_format,
        ) else {
            if hudless.is_some() {
                commands.entity(entity).remove::<HudlessFrame>();
            }
            continue;
        };
        // Exactly what Bevy copies the finished picture to the window with: where there is no user
        // interface, both have to be the same to the last bit.
        let key = BlitPipelineKey {
            target_format,
            blend_state: None,
            samples: 1,
            source_space: ResolvedCompositingSpace::space(space),
        };
        if let Some(hudless) = hudless
            && hudless.size == size
            && hudless.key == key
        {
            hudless.captured.store(false, Ordering::Relaxed);
            continue;
        }
        let pipeline = pipelines.specialize(&cache, &blit, key);
        cache.block_on_render_pipeline(pipeline);
        commands.entity(entity).insert(HudlessFrame {
            frame: Frame::new(device.wgpu_device(), "framegen_hudless", size),
            size,
            pipeline,
            key,
            captured: false.into(),
        });
    }
}

/// Copies the finished picture, before the user interface.
pub(crate) fn capture_hudless(
    view: ViewQuery<(&HudlessFrame, &ViewTarget)>,
    cache: Res<PipelineCache>,
    blit: Res<BlitPipeline>,
    mut ctx: RenderContext,
) {
    let (hudless, target) = view.into_inner();
    let Some(pipeline) = cache.get_render_pipeline(hudless.pipeline) else {
        return;
    };
    let group = blit.create_bind_group(ctx.render_device(), target.main_texture_view(), &cache);
    let mut pass = ctx
        .command_encoder()
        .begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("framegen_hudless"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &hudless.frame.srgb,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
    pass.set_pipeline(pipeline);
    pass.set_bind_group(0, Some(&*group), &[]);
    pass.draw(0..3, 0..1);
    hudless.captured.store(true, Ordering::Relaxed);
}

/// The frame generator of a window, on its render world entity.
#[derive(Component, Default)]
pub(crate) struct WindowGenerator {
    generator: Option<Generator>,
    gate: ResizeGate,
    building: Option<(Built, Mutex<Building<Generator>>)>,
    /// What could not be built, so that it is not tried again every frame.
    failed: Option<Built>,
    frame_id: u64,
    /// Where the camera was, and which one.
    previous: Option<(Entity, View)>,
    /// The generator has seen the previous frame.
    warm: bool,
}

impl WindowGenerator {
    /// Builds the generator for `wanted`; whether there is one.
    fn build(&mut self, wanted: Built, gpu: Gpu) -> bool {
        if self.failed == Some(wanted) || wanted.output.min_element() < 64 {
            return false;
        }
        if let Some((_, building)) = self.building.as_mut().filter(|(built, _)| *built == wanted) {
            let building = building.get_mut().unwrap_or_else(|e| e.into_inner());
            let Some(result) = building.take() else {
                return false;
            };
            self.building = None;
            return match result {
                Ok(generator) => {
                    self.generator = Some(generator);
                    true
                }
                Err(error) => {
                    error!("no frames are generated: {error}");
                    self.failed = Some(wanted);
                    false
                }
            };
        }
        self.building = None;
        let current = self.generator.as_ref().map(|g| g.built.gate_key());
        if self.gate.may_build(current, wanted.gate_key()) {
            // The old one first: both may not fit into video memory at once.
            self.generator = None;
            let building = Generator::build(wanted, gpu);
            self.building = Some((wanted, Mutex::new(building)));
        }
        false
    }
}

impl Built {
    fn gate_key(&self) -> (UVec2, UVec2) {
        // What else it is built for changes by choice, not by dragging an edge, but waiting a few
        // frames for that too does not hurt.
        let kind = self.technique as u32 * 2 + u32::from(self.hudless);
        let kind = UVec2::new(kind, self.generated as u32);
        (self.output, self.render * 8 + kind)
    }
}

/// What a generator is built for.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Built {
    technique: ActiveTechnique,
    render: UVec2,
    output: UVec2,
    hudless: bool,
    generated: usize,
}

/// Where the camera was.
#[derive(Clone, Copy)]
#[cfg_attr(not(dlss), allow(dead_code))]
pub(crate) struct View {
    pub world_from_view: Mat4,
    pub clip_from_view: Mat4,
}

#[cfg(dlss)]
impl View {
    pub fn clip_from_world(&self) -> Mat4 {
        self.clip_from_view * self.world_from_view.inverse()
    }
}

struct Generator {
    built: Built,
    kind: GeneratorKind,
}

enum GeneratorKind {
    #[cfg(feature = "fsr")]
    Fsr(Box<crate::fsr::FsrFrameGenerator>),
    #[cfg(dlss)]
    Dlss(crate::dlss::DlssFrameGenerator),
    /// Nothing was compiled in.
    #[cfg(not(any(feature = "fsr", dlss)))]
    Never(std::convert::Infallible),
}

/// What generating takes.
#[derive(Clone, Copy)]
struct Gpu<'a> {
    device: &'a wgpu::Device,
    queue: &'a wgpu::Queue,
    #[cfg(dlss)]
    ngx: Option<&'a std::sync::Arc<crate::dlss::Ngx>>,
}

/// Everything there is to generate from.
#[cfg_attr(not(dlss), allow(dead_code))]
pub(crate) struct GenerateInputs<'a> {
    pub color: &'a wgpu::Texture,
    pub hudless: Option<&'a wgpu::Texture>,
    pub depth: &'a wgpu::Texture,
    pub motion_vectors: &'a wgpu::Texture,
    pub outputs: Vec<&'a wgpu::Texture>,
    pub render_size: UVec2,
    pub output_size: UVec2,
    /// In pixels of the render resolution, as the picture moved.
    pub jitter: [f32; 2],
    pub camera: CameraFrame,
    pub view: View,
    pub previous: View,
    pub frame_id: u64,
    pub reset: bool,
    pub internals: bool,
}

impl Generator {
    fn build(built: Built, gpu: Gpu) -> Building<Self> {
        match built.technique {
            #[cfg(feature = "fsr")]
            ActiveTechnique::Fsr => {
                let device = gpu.device.clone();
                Building::on_thread(move || {
                    let fsr = crate::fsr::FsrFrameGenerator::new(
                        &device,
                        built.render.to_array(),
                        built.output.to_array(),
                        built.hudless,
                    )?;
                    Ok(Self {
                        built,
                        kind: GeneratorKind::Fsr(Box::new(fsr)),
                    })
                })
            }
            // On this thread: it submits to the queue, and is quick.
            #[cfg(dlss)]
            ActiveTechnique::Dlss if let Some(ngx) = gpu.ngx => {
                let dlss = crate::dlss::DlssFrameGenerator::new(
                    ngx,
                    built.render.to_array(),
                    built.output.to_array(),
                );
                Building::Done(Some(dlss.map(|dlss| Self {
                    built,
                    kind: GeneratorKind::Dlss(dlss),
                })))
            }
            #[allow(unreachable_patterns)]
            technique => {
                let _ = gpu;
                Building::Done(Some(Err(FrameGenError::NotCompiledIn(technique))))
            }
        }
    }

    /// Generates the frames and submits that to the GPU.
    fn generate(&mut self, gpu: Gpu, inputs: &GenerateInputs) -> Result<(), FrameGenError> {
        match &mut self.kind {
            #[cfg(dlss)]
            GeneratorKind::Dlss(dlss) => dlss.generate(gpu.queue, inputs),
            #[cfg(not(any(feature = "fsr", dlss)))]
            GeneratorKind::Never(never) => match *never {},
            #[cfg(feature = "fsr")]
            GeneratorKind::Fsr(fsr) => {
                let transform = inputs.view.world_from_view;
                let axis = |axis: Vec4| axis.truncate().normalize_or_zero().to_array();
                let encoder = gpu
                    .device
                    .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                        label: Some("fsr_frame_generation"),
                    });
                let encoder = fsr.record(
                    encoder,
                    &crate::fsr::FsrGenerateInputs {
                        color: inputs.color,
                        hudless: inputs.hudless,
                        depth: inputs.depth,
                        motion_vectors: inputs.motion_vectors,
                        output: inputs.outputs[0],
                        motion_vector_scale: motion_vector_scale(inputs.render_size),
                        jitter: inputs.jitter,
                        delta_ms: inputs.camera.delta_ms,
                        near: inputs.camera.near,
                        far: inputs.camera.far,
                        fov_y: inputs.camera.fov_y,
                        camera_position: transform.w_axis.truncate().to_array(),
                        camera_axes: [
                            axis(transform.y_axis),
                            axis(transform.x_axis),
                            axis(-transform.z_axis),
                        ],
                        frame_id: inputs.frame_id,
                        reset: inputs.reset,
                        debug_view: inputs.internals,
                    },
                )?;
                gpu.queue.submit([encoder.finish()]);
                Ok(())
            }
        }
    }
}

/// Generates from what was just rendered and hands everything to the presenting thread.
#[allow(clippy::type_complexity)]
pub(crate) fn generate_and_present(
    mut commands: Commands,
    device: Res<RenderDevice>,
    queue: Res<RenderQueue>,
    #[cfg(dlss)] dlss: Option<Res<crate::DlssContext>>,
    cameras: Query<(
        Entity,
        &ExtractedFrameGeneration,
        &ExtractedCamera,
        &ExtractedView,
        &CameraFrame,
        Option<&ViewInputs>,
        Option<&HudlessFrame>,
        Option<&TemporalJitter>,
        &Msaa,
    )>,
    window_closes: Res<WindowCloses>,
    mut windows: Query<(
        Entity,
        &MainEntity,
        &mut WindowPresenter,
        &mut WindowGenerator,
    )>,
) {
    let gpu = Gpu {
        device: device.wgpu_device(),
        queue: &queue,
        #[cfg(dlss)]
        ngx: dlss.as_ref().map(|dlss| &dlss.0),
    };
    for (entity, main, mut presenter, mut generator) in &mut windows {
        let generated = cameras
            .iter()
            .find(|(_, _, camera, ..)| is_window(camera, main))
            .map_or(0, |camera| {
                generate(gpu, camera, &presenter, &mut generator)
            });
        if !presenter.present(generated) {
            commands.queue(move |world: &mut World| abandon(world, entity));
        }
        // A swapchain is dropped, for which every presenting thread has to be idle.
        if window_closes.0 {
            presenter.sync();
        }
    }
}

/// Generates the frames to go before the current one of `presenter`. How many there are.
fn generate(
    gpu: Gpu,
    (entity, generation, camera, view, frame, inputs, hudless, jitter, msaa): (
        Entity,
        &ExtractedFrameGeneration,
        &ExtractedCamera,
        &ExtractedView,
        &CameraFrame,
        Option<&ViewInputs>,
        Option<&HudlessFrame>,
        Option<&TemporalJitter>,
        &Msaa,
    ),
    presenter: &WindowPresenter,
    state: &mut WindowGenerator,
) -> usize {
    state.frame_id += 1;
    // Anything that leaves early leaves a gap in the generator's history.
    let warm = std::mem::replace(&mut state.warm, false);
    let now = View {
        world_from_view: view.world_from_view.to_matrix(),
        clip_from_view: view.clip_from_view,
    };
    // Another camera sees something else altogether.
    let previous = state
        .previous
        .replace((entity, now))
        .and_then(|(camera, view)| (camera == entity).then_some(view));
    let Some((rendered, outputs)) = presenter.current() else {
        return 0;
    };
    let wanted = generation.generated_frames().min(outputs.len());
    if wanted == 0 {
        return 0;
    }
    if *msaa != Msaa::Off {
        warn_once!("FrameGeneration needs Msaa::Off on its camera: nothing is generated");
        return 0;
    }
    let Some(inputs) = inputs.filter(|inputs| inputs.filled()) else {
        return 0;
    };
    let output = UVec2::new(rendered.texture.width(), rendered.texture.height());
    if camera.physical_target_size != Some(output)
        || view.viewport != uvec4(0, 0, output.x, output.y)
    {
        // A viewport, or a window that was resized just now.
        return 0;
    }
    let hudless = hudless
        .filter(|hudless| hudless.size == output && hudless.captured.load(Ordering::Relaxed))
        .map(|hudless| &hudless.frame.texture);
    if generation.protect_ui && hudless.is_none() {
        return 0;
    }
    let built = Built {
        technique: generation.technique,
        render: inputs.size,
        output,
        hudless: hudless.is_some(),
        generated: wanted,
    };
    if state.generator.as_ref().map(|generator| generator.built) != Some(built) {
        if !state.build(built, gpu) {
            return 0;
        }
    } else {
        state.building = None;
    }
    let Some(generator) = &mut state.generator else {
        return 0;
    };
    let reset = generation.reset || !warm || previous.is_none();
    let outputs = &outputs[..wanted];
    let result = generator.generate(
        gpu,
        &GenerateInputs {
            color: &rendered.texture,
            hudless,
            depth: &inputs.depth,
            motion_vectors: &inputs.motion_vectors,
            outputs: outputs.iter().map(|frame| &frame.texture).collect(),
            render_size: inputs.size,
            output_size: output,
            jitter: jitter.map_or([0.0; 2], |jitter| (-jitter.offset).to_array()),
            camera: *frame,
            view: now,
            previous: previous.unwrap_or(now),
            frame_id: state.frame_id,
            reset,
            internals: generation.debug == FrameGenerationDebug::Internals,
        },
    );
    if let Err(error) = result {
        error!("no frames are generated: {error}");
        state.generator = None;
        state.failed = Some(built);
        return 0;
    }
    state.warm = true;
    if reset {
        // There is nothing between two frames that have nothing to do with each other.
        return 0;
    }
    if generation.debug == FrameGenerationDebug::OnlyGenerated {
        show_only(gpu, &outputs[0], rendered);
    }
    wanted
}

/// Puts a generated frame in the place of the rendered one.
fn show_only(gpu: Gpu, generated: &Frame, rendered: &Frame) {
    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("framegen_only_generated"),
        });
    encoder.copy_texture_to_texture(
        generated.texture.as_image_copy(),
        rendered.texture.as_image_copy(),
        rendered.texture.size(),
    );
    gpu.queue.submit([encoder.finish()]);
}
