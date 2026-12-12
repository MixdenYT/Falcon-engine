//! Temporal upscaling of a camera.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use bevy::camera::{Camera3d, CameraMainTextureUsages, Hdr, MainPassResolutionOverride};
use bevy::core_pipeline::prepass::{DepthPrepass, MotionVectorPrepass};
use bevy::diagnostic::FrameCount;
use bevy::log::{error, warn_once};
use bevy::platform::collections::HashSet;
use bevy::prelude::*;
use bevy::render::camera::{ExtractedCamera, MipBias, TemporalJitter};
use bevy::render::render_resource::{TextureFormat, TextureUsages};
use bevy::render::renderer::{RenderContext, RenderDevice, ViewQuery};
use bevy::render::view::{ExtractedView, Msaa, ViewTarget};

use crate::FrameGenError;
use crate::building::Building;
use crate::camera::{CameraFrame, ResizeGate, jitter, motion_vector_scale};
use crate::inputs::ViewInputs;
use crate::technique::{ActiveTechnique, Technique};

/// Renders a camera below the resolution of its window and reconstructs the full picture, which is
/// anti-aliased on the way.
///
/// On a perspective `Camera3d` with [`Msaa::Off`] that covers its whole target. The component brings
/// the prepasses, the jitter and [`Hdr`] it needs; leave out other temporal anti-aliasing. Without a
/// technique that runs here ([`FrameGenSupport`](crate::FrameGenSupport)) the camera renders at full
/// resolution as if the component was not there.
///
/// Materials without a depth and motion vector prepass ghost, as with Bevy's own TAA.
#[derive(Component, Reflect, Clone, Copy, Debug, PartialEq)]
#[reflect(Component, Default, Clone, PartialEq)]
#[require(TemporalJitter, MipBias(0.0), DepthPrepass, MotionVectorPrepass, Hdr)]
pub struct Upscaling {
    /// What does it.
    pub technique: Technique,
    /// How far below the target's resolution is rendered.
    pub quality: UpscalingQuality,
    /// Sharpening of the result, 0 (none) to 1. FSR only: DLSS has none any more, use Bevy's
    /// `ContrastAdaptiveSharpening` there.
    pub sharpness: f32,
    /// Forget the frames before: set it on a camera cut, it goes back to `false` by itself.
    pub reset: bool,
}

impl Default for Upscaling {
    fn default() -> Self {
        Self {
            technique: Technique::Auto,
            quality: UpscalingQuality::Quality,
            sharpness: 0.0,
            reset: false,
        }
    }
}

/// How far below the target's resolution is rendered, per axis.
#[derive(Reflect, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum UpscalingQuality {
    /// Full resolution: anti-aliasing alone (DLAA, FSR Native AA).
    NativeAa,
    /// 1 / 1.5.
    #[default]
    Quality,
    /// 1 / 1.7.
    Balanced,
    /// 1 / 2.
    Performance,
    /// 1 / 3.
    UltraPerformance,
}

impl UpscalingQuality {
    /// All of them, best picture first.
    pub const ALL: [Self; 5] = [
        Self::NativeAa,
        Self::Quality,
        Self::Balanced,
        Self::Performance,
        Self::UltraPerformance,
    ];

    /// The output resolution divided by the rendered one, per axis.
    pub fn ratio(self) -> f32 {
        match self {
            Self::NativeAa => 1.0,
            Self::Quality => 1.5,
            Self::Balanced => 1.7,
            Self::Performance => 2.0,
            Self::UltraPerformance => 3.0,
        }
    }

    /// The resolution to render at for `output`. FSR's; DLSS chooses its own, close to it.
    pub fn render_size(self, output: UVec2) -> UVec2 {
        (output.as_vec2() / self.ratio()).as_uvec2().max(UVec2::ONE)
    }
}

/// [`Upscaling`] in the render world, with the technique decided.
#[derive(Component, Clone, Copy, Debug, PartialEq)]
pub(crate) struct ExtractedUpscaling {
    pub technique: ActiveTechnique,
    pub quality: UpscalingQuality,
    pub sharpness: f32,
    pub reset: bool,
}

/// The upscaler of a view.
#[derive(Component)]
pub(crate) struct ViewUpscaler {
    upscaler: Mutex<Upscaler>,
    built: Built,
    pub render: UVec2,
    phases: u32,
    /// The last frame is not in its history.
    fresh: bool,
    /// It did run for the frame that is being rendered.
    ran: AtomicBool,
    /// It did not run.
    broken: AtomicBool,
    /// What DLSS on DirectX 12 is to run on, once everything before is submitted.
    #[cfg(all(dlss, windows))]
    deferred: Mutex<Option<crate::dlss::DlssUpscaleInputs>>,
}

/// What an upscaler is built for.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Built {
    technique: ActiveTechnique,
    quality: UpscalingQuality,
    output: UVec2,
}

impl Built {
    fn gate_key(&self) -> (UVec2, UVec2) {
        let kind = UVec2::new(self.technique as u32, self.quality as u32);
        (self.output, kind)
    }
}

/// The upscaler being built for a view, and what could not be built.
#[derive(Component, Default)]
pub(crate) struct UpscalerState {
    gate: ResizeGate,
    building: Option<(Built, Mutex<Building<Upscaler>>)>,
    /// So that it is not tried again every frame.
    failed: Option<Built>,
}

impl UpscalerState {
    /// The upscaler for `wanted`, once it is built; starts building it.
    fn build(
        &mut self,
        current: Option<Built>,
        wanted: Built,
        builder: &Builder,
    ) -> Option<Upscaler> {
        if self.failed == Some(wanted) {
            return None;
        }
        if let Some((_, building)) = self.building.as_mut().filter(|(built, _)| *built == wanted) {
            let result = building
                .get_mut()
                .unwrap_or_else(|e| e.into_inner())
                .take()?;
            self.building = None;
            return match result {
                Ok(upscaler) => Some(upscaler),
                Err(error) => {
                    error!("upscaling is off: {error}");
                    self.failed = Some(wanted);
                    None
                }
            };
        }
        // Another one is no longer wanted.
        self.building = None;
        let current = current.map(|built| built.gate_key());
        if self.gate.may_build(current, wanted.gate_key()) {
            let building = Upscaler::build(wanted, builder);
            self.building = Some((wanted, Mutex::new(building)));
        }
        None
    }
}

enum Upscaler {
    #[cfg(feature = "fsr")]
    Fsr(Box<crate::fsr::FsrUpscaler>),
    #[cfg(dlss)]
    Dlss(crate::dlss::DlssUpscaler),
    /// Nothing was compiled in.
    #[cfg(not(any(feature = "fsr", dlss)))]
    Never(std::convert::Infallible),
}

/// What building takes.
struct Builder<'a> {
    device: &'a wgpu::Device,
    #[cfg(dlss)]
    ngx: Option<&'a std::sync::Arc<crate::dlss::Ngx>>,
}

impl Upscaler {
    fn build(built: Built, builder: &Builder) -> Building<Self> {
        match built.technique {
            #[cfg(feature = "fsr")]
            ActiveTechnique::Fsr => {
                let device = builder.device.clone();
                let render = built.quality.render_size(built.output).to_array();
                Building::on_thread(move || {
                    crate::fsr::FsrUpscaler::new(&device, render, built.output.to_array())
                        .map(|fsr| Self::Fsr(Box::new(fsr)))
                })
            }
            // On this thread: it submits to the queue, and is quick.
            #[cfg(dlss)]
            ActiveTechnique::Dlss if let Some(ngx) = builder.ngx => {
                let dlss =
                    crate::dlss::DlssUpscaler::new(ngx, built.quality, built.output.to_array());
                Building::Done(Some(dlss.map(Self::Dlss)))
            }
            #[allow(unreachable_patterns)]
            technique => {
                let _ = builder.device;
                Building::Done(Some(Err(FrameGenError::NotCompiledIn(technique))))
            }
        }
    }

    fn render_size(&self) -> UVec2 {
        match self {
            #[cfg(feature = "fsr")]
            Self::Fsr(upscaler) => upscaler.render_size().into(),
            #[cfg(dlss)]
            Self::Dlss(upscaler) => upscaler.render_size().into(),
            #[cfg(not(any(feature = "fsr", dlss)))]
            Self::Never(never) => match *never {},
        }
    }

    fn jitter_phase_count(&self) -> u32 {
        match self {
            #[cfg(feature = "fsr")]
            Self::Fsr(upscaler) => upscaler.jitter_phase_count(),
            #[cfg(dlss)]
            Self::Dlss(upscaler) => upscaler.jitter_phase_count(),
            #[cfg(not(any(feature = "fsr", dlss)))]
            Self::Never(never) => match *never {},
        }
    }
}

/// Keeps an upscaler for every view that wants one, and renders the view at its resolution.
#[allow(clippy::type_complexity)]
pub(crate) fn prepare_upscalers(
    mut commands: Commands,
    device: Res<RenderDevice>,
    frame_count: Res<FrameCount>,
    #[cfg(dlss)] dlss: Option<Res<crate::DlssContext>>,
    mut views: Query<(
        Entity,
        &ExtractedView,
        &ExtractedUpscaling,
        &Msaa,
        &ExtractedCamera,
        &mut Camera3d,
        (Has<DepthPrepass>, Has<MotionVectorPrepass>),
        Option<&mut TemporalJitter>,
        Option<&mut MipBias>,
        Option<&mut ViewUpscaler>,
        Option<&mut UpscalerState>,
    )>,
    mut main_textures: Query<(
        &ExtractedCamera,
        &ExtractedView,
        &Msaa,
        &mut CameraMainTextureUsages,
    )>,
) {
    let mut upscaled = HashSet::new();
    let builder = Builder {
        device: device.wgpu_device(),
        #[cfg(dlss)]
        ngx: dlss.as_ref().map(|dlss| &dlss.0),
    };
    for (
        entity,
        view,
        upscaling,
        msaa,
        camera,
        mut camera_3d,
        prepasses,
        mut temporal_jitter,
        mut mip_bias,
        upscaler,
        state,
    ) in &mut views
    {
        let mut commands = commands.entity(entity);
        let Some(mut state) = state else {
            // Next frame.
            commands.insert(UpscalerState::default());
            full_resolution(&mut commands, temporal_jitter, mip_bias);
            continue;
        };
        let output = view.viewport.zw();
        if !usable(view, camera, msaa, prepasses, temporal_jitter.is_some()) {
            commands.remove::<ViewUpscaler>();
            full_resolution(&mut commands, temporal_jitter, mip_bias);
            continue;
        }
        let upscaler = match upscaler {
            Some(upscaler) if upscaler.broken.load(Ordering::Relaxed) => {
                state.failed = Some(upscaler.built);
                commands.remove::<ViewUpscaler>();
                None
            }
            upscaler => upscaler,
        };
        upscaled.insert((camera.target.clone(), view.target_format, *msaa));
        // The depth is read as a texture.
        camera_3d.depth_texture_usages = (TextureUsages::from(camera_3d.depth_texture_usages)
            | TextureUsages::TEXTURE_BINDING)
            .into();

        let wanted = Built {
            technique: upscaling.technique,
            quality: upscaling.quality,
            output,
        };
        let current = upscaler.as_deref().map(|upscaler| upscaler.built);
        let (render, phases) = if current != Some(wanted)
            && let Some(new) = state.build(current, wanted, &builder)
        {
            let (render, phases) = (new.render_size(), new.jitter_phase_count());
            commands.insert(ViewUpscaler {
                upscaler: Mutex::new(new),
                built: wanted,
                render,
                phases,
                fresh: true,
                ran: false.into(),
                broken: false.into(),
                #[cfg(all(dlss, windows))]
                deferred: Mutex::new(None),
            });
            (render, phases)
        } else if let Some(mut upscaler) = upscaler
            && upscaler.built.output == output
        {
            // Maybe of another quality, until the right one is built.
            let ran = upscaler.ran.swap(false, Ordering::Relaxed);
            upscaler.fresh = !ran;
            (upscaler.render, upscaler.phases)
        } else {
            full_resolution(&mut commands, temporal_jitter, mip_bias);
            continue;
        };
        if let Some(temporal_jitter) = &mut temporal_jitter {
            temporal_jitter.offset = jitter(frame_count.0, phases).into();
        }
        if let Some(mip_bias) = &mut mip_bias {
            mip_bias.0 = (render.x as f32 / output.x as f32).log2() - 1.0;
        }
        if render == output {
            commands.remove::<MainPassResolutionOverride>();
        } else {
            commands.insert(MainPassResolutionOverride(render));
        }
    }
    // The upscaled picture is written by compute. Cameras that are equal in all of this share their
    // main textures, and draw over each other's picture that way: it has to stay equal.
    for (camera, view, msaa, mut usages) in &mut main_textures {
        if upscaled.contains(&(camera.target.clone(), view.target_format, *msaa)) {
            usages.0 |= TextureUsages::STORAGE_BINDING;
            // The stand-in for NGX copies.
            #[cfg(dlss_stub)]
            {
                usages.0 |= TextureUsages::COPY_DST;
            }
        }
    }
}

/// Whether a view can be upscaled at all.
fn usable(
    view: &ExtractedView,
    camera: &ExtractedCamera,
    msaa: &Msaa,
    (depth, motion_vectors): (bool, bool),
    jitter: bool,
) -> bool {
    let output = view.viewport.zw();
    if *msaa != Msaa::Off {
        warn_once!("Upscaling needs Msaa::Off on its camera: rendering at full resolution");
        false
    } else if view.viewport.xy() != UVec2::ZERO
        || camera
            .physical_target_size
            .is_some_and(|size| size != output)
    {
        warn_once!("Upscaling needs a camera without a viewport: rendering at full resolution");
        false
    } else if view.target_format != TextureFormat::Rgba16Float {
        warn_once!("Upscaling needs Hdr on its camera: rendering at full resolution");
        false
    } else if !jitter {
        warn_once!("Upscaling needs TemporalJitter on its camera: rendering at full resolution");
        false
    } else if !depth || !motion_vectors {
        // `prepare_inputs` warns.
        false
    } else {
        // Below that there is nothing to reconstruct.
        output.min_element() >= 32
    }
}

/// Renders a view as if there was no upscaling.
fn full_resolution(
    commands: &mut EntityCommands,
    jitter: Option<Mut<TemporalJitter>>,
    mip_bias: Option<Mut<MipBias>>,
) {
    if let Some(mut jitter) = jitter {
        jitter.offset = Vec2::ZERO;
    }
    if let Some(mut mip_bias) = mip_bias {
        mip_bias.0 = 0.0;
    }
    commands.remove::<MainPassResolutionOverride>();
}

/// Upscales the view, after [`copy_inputs`](crate::inputs::copy_inputs) and before everything else
/// that is post-processing.
pub(crate) fn upscale(
    view: ViewQuery<(
        &ExtractedUpscaling,
        &ViewUpscaler,
        &ViewInputs,
        &CameraFrame,
        &TemporalJitter,
        &ViewTarget,
        &ExtractedView,
    )>,
    mut ctx: RenderContext,
) {
    let (upscaling, upscaler, inputs, camera, jitter, target, view) = view.into_inner();
    let Some(color) = &inputs.color else { return };
    if !inputs.filled()
        || inputs.size != upscaler.render
        || view.viewport.zw() != upscaler.built.output
    {
        return;
    }
    let write = target.post_process_write();
    // Bevy jitters the projection, which moves the picture the other way.
    let jitter = (-jitter.offset).to_array();
    let reset = upscaling.reset || upscaler.fresh;
    let mut guard = upscaler.upscaler.lock().unwrap_or_else(|e| e.into_inner());
    let result: Result<(), FrameGenError> = match &mut *guard {
        #[cfg(feature = "fsr")]
        Upscaler::Fsr(fsr) => {
            let encoder = ctx.render_device().wgpu_device().create_command_encoder(
                &wgpu::CommandEncoderDescriptor {
                    label: Some("fsr_upscaling"),
                },
            );
            fsr.record(
                encoder,
                &crate::fsr::FsrUpscaleInputs {
                    color,
                    depth: &inputs.depth,
                    motion_vectors: &inputs.motion_vectors,
                    output: write.destination_texture,
                    motion_vector_scale: motion_vector_scale(inputs.size),
                    jitter,
                    sharpness: upscaling.sharpness,
                    delta_ms: camera.delta_ms,
                    near: camera.near,
                    far: camera.far,
                    fov_y: camera.fov_y,
                    reset,
                },
            )
            .map(|encoder| ctx.add_command_buffer(encoder.finish()))
        }
        #[cfg(dlss)]
        Upscaler::Dlss(dlss) => {
            let inputs = crate::dlss::DlssUpscaleInputs {
                color: color.clone(),
                depth: inputs.depth.clone(),
                motion_vectors: inputs.motion_vectors.clone(),
                output: (**write.destination_texture).clone(),
                motion_vector_scale: motion_vector_scale(inputs.size),
                jitter,
                delta_ms: camera.delta_ms,
                reset,
            };
            ctx.add_command_buffer(dlss.prepare(&inputs));
            if dlss.executes() {
                #[cfg(windows)]
                {
                    *upscaler.deferred.lock().unwrap_or_else(|e| e.into_inner()) = Some(inputs);
                }
                Ok(())
            } else {
                dlss.evaluate(&inputs)
                    .map(|commands| commands.into_iter().for_each(|c| ctx.add_command_buffer(c)))
            }
        }
        #[cfg(not(any(feature = "fsr", dlss)))]
        Upscaler::Never(never) => match *never {},
    };
    match result {
        Ok(()) => upscaler.ran.store(true, Ordering::Relaxed),
        Err(error) => upscaler.failed(&error, target),
    }
}

impl ViewUpscaler {
    /// The frame stays as it was rendered, the next one is rendered at full resolution.
    fn failed(&self, error: &FrameGenError, target: &ViewTarget) {
        error!("upscaling failed: {error}");
        self.broken.store(true, Ordering::Relaxed);
        // Back to the texture that was the source.
        target.post_process_write();
    }
}

/// Runs DLSS on DirectX 12.
///
/// wgpu does not let anything else record into its DirectX 12 command lists, so DLSS has its own,
/// which goes to the queue by itself. That has to be after everything recorded for the view so far,
/// and before everything that comes: hence the submission in the middle of the frame, where Vulkan
/// just adds a command buffer.
#[cfg(all(dlss, windows))]
pub(crate) fn upscale_deferred(
    view: ViewQuery<(&ViewUpscaler, &ViewTarget)>,
    mut commands: bevy::render::renderer::FlushCommands,
) {
    let (upscaler, target) = view.into_inner();
    let deferred = upscaler
        .deferred
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    let Some(inputs) = deferred else { return };
    commands.flush();
    let mut guard = upscaler.upscaler.lock().unwrap_or_else(|e| e.into_inner());
    if let Upscaler::Dlss(dlss) = &mut *guard
        && let Err(error) = dlss.evaluate(&inputs)
    {
        upscaler.failed(&error, target);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_sizes() {
        let output = UVec2::new(1920, 1080);
        let size = |quality: UpscalingQuality| quality.render_size(output);
        assert_eq!(size(UpscalingQuality::NativeAa), output);
        assert_eq!(size(UpscalingQuality::Quality), UVec2::new(1280, 720));
        assert_eq!(size(UpscalingQuality::Performance), UVec2::new(960, 540));
        assert_eq!(
            size(UpscalingQuality::UltraPerformance),
            UVec2::new(640, 360)
        );
        assert_eq!(
            UpscalingQuality::UltraPerformance.render_size(UVec2::ONE),
            UVec2::ONE
        );
    }

    #[test]
    fn qualities_go_down() {
        assert!(
            UpscalingQuality::ALL
                .windows(2)
                .all(|pair| pair[0].ratio() < pair[1].ratio())
        );
    }

    #[cfg(feature = "fsr")]
    #[test]
    fn a_failure_falls_back_to_full_resolution() {
        use crate::inputs::copy_inputs;
        use crate::scene::{app, camera, plain, run, run_until};
        use bevy::core_pipeline::Core3d;
        use bevy::render::RenderApp;

        #[derive(Resource, Clone, Default)]
        struct Sabotage(std::sync::Arc<AtomicBool>);

        impl Plugin for Sabotage {
            fn build(&self, app: &mut App) {
                app.add_plugins(crate::FrameGenPlugin::default());
                let render_app = app.sub_app_mut(RenderApp);
                render_app.insert_resource(self.clone()).add_systems(
                    Core3d,
                    (
                        replace_color::<false>
                            .after(copy_inputs)
                            .before(super::upscale),
                        replace_color::<true>.after(super::upscale),
                    ),
                );
            }
        }

        /// Gives FSR a colour it cannot read, or one it can.
        fn replace_color<const READABLE: bool>(
            on: Res<Sabotage>,
            device: Res<RenderDevice>,
            mut inputs: Query<&mut ViewInputs>,
        ) {
            for mut inputs in &mut inputs {
                if on.0.load(Ordering::Relaxed) {
                    inputs.color = Some(crate::textures::storage_texture(
                        device.wgpu_device(),
                        "sabotage",
                        inputs.size.to_array(),
                        if READABLE {
                            TextureFormat::Rgba16Float
                        } else {
                            TextureFormat::Rgba16Uint
                        },
                    ));
                }
            }
        }

        let on = Sabotage::default();
        let mut app = app(on.clone(), false);
        if !app.world().resource::<crate::FrameGenSupport>().fsr {
            eprintln!("skipped, no FSR");
            return;
        }
        let plain = plain(&mut app);
        camera(&mut app).insert(Upscaling {
            technique: Technique::Fsr,
            quality: UpscalingQuality::Performance,
            ..default()
        });
        let difference = |picture: &[f32]| {
            let squares = picture.iter().zip(&plain).map(|(a, b)| (a - b).powi(2));
            squares.sum::<f32>() / plain.len() as f32
        };
        // Hdr alone changes it for a moment.
        run(&mut app, 60);
        run_until(&mut app, "upscaling", |picture| difference(picture) > 1e-4);
        on.0.store(true, Ordering::Relaxed);
        run(&mut app, 30);
        run_until(&mut app, "full resolution", |picture| {
            difference(picture) < 1e-5
        });
    }
}
