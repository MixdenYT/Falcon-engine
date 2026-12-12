//! The thread that owns a window's surface and presents to it.
//!
//! A frame and the one generated before it are done at the same time but belong on screen half a
//! frame apart. Waiting for that on the render thread would hold up the next frame, so the surface
//! moves to a thread of its own, which may sleep as long as it has to.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use bevy::log::{debug, error, trace, warn};

use super::pacing::{Pacer, sleep_until};

/// How long the screen gets to show what was presented before the swapchain is replaced by one that
/// may present differently.
///
/// Frames wait in line with v-sync, more of them than usual with generated ones in between. Wayland
/// compositors that are told to show the next frame without waiting while there still is a line can
/// stop giving images back for seconds (seen with Hyprland 0.56 and Mesa 26.2).
const DRAIN: Duration = Duration::from_millis(60);

/// Frames counted by the presenting thread.
#[derive(Debug, Default)]
pub(crate) struct Counters {
    pub rendered: AtomicU64,
    pub generated: AtomicU64,
}

pub(crate) enum Message {
    /// A rendered frame, with the frames generated to go before it.
    Present {
        /// Handed back once the textures may be written again.
        slot: usize,
        generated: Vec<wgpu::TextureView>,
        rendered: wgpu::TextureView,
    },
    /// The window was resized or wants another present mode. Answered once it is done.
    Configure(wgpu::SurfaceConfiguration, Sender<()>),
    /// Answered once everything sent before is done.
    Sync(Sender<()>),
}

/// The thread, from the outside. Dropping it stops it and the surface with it.
pub(crate) struct PresentThread {
    messages: Option<Sender<Message>>,
    /// Slots that are free again.
    pub free: Receiver<usize>,
    state: Arc<State>,
    thread: Option<JoinHandle<()>>,
}

/// What the thread and its owner know of each other.
#[derive(Default)]
struct State {
    /// The surface no longer fits its window.
    outdated: AtomicBool,
    /// The surface is of no use any more, there has to be another.
    lost: AtomicBool,
    /// The owner is waiting for everything sent so far.
    hurry: AtomicBool,
}

impl PresentThread {
    pub fn spawn(
        device: wgpu::Device,
        queue: wgpu::Queue,
        surface: wgpu::Surface<'static>,
        configuration: wgpu::SurfaceConfiguration,
        counters: Arc<Counters>,
    ) -> std::io::Result<Self> {
        let (messages, inbox) = channel();
        let (release, free) = channel();
        let blit = Blit::new(&device, &configuration);
        let state = Arc::new(State::default());
        let presenter_state = state.clone();
        let thread = std::thread::Builder::new()
            .name("framegen present".into())
            .spawn(move || {
                Presenter {
                    device,
                    queue,
                    surface,
                    present_mode: configuration.present_mode,
                    blit,
                    counters,
                    pacer: Pacer::default(),
                    state: presenter_state,
                    stuck: false,
                }
                .run(inbox, release);
            })?;
        Ok(Self {
            messages: Some(messages),
            free,
            state,
            thread: Some(thread),
        })
    }

    /// Whether the thread took it; it does not once it has died.
    pub fn send(&self, message: Message) -> bool {
        self.messages
            .as_ref()
            .is_some_and(|messages| messages.send(message).is_ok())
    }

    /// Whether the surface has to be configured again.
    pub fn outdated(&self) -> bool {
        self.state.outdated.load(Ordering::Relaxed)
    }

    /// Whether the surface has to be replaced by another.
    pub fn lost(&self) -> bool {
        self.state.lost.load(Ordering::Relaxed)
    }

    /// Configures the surface and waits for it.
    ///
    /// wgpu refuses to configure a surface while any thread submits work, so this has to be called
    /// where nothing else can: in an exclusive system, with every other presenting thread idle.
    pub fn configure(&self, configuration: wgpu::SurfaceConfiguration) {
        self.ask(|answer| Message::Configure(configuration, answer));
    }

    /// Waits until the thread has nothing left to do.
    pub fn sync(&self) {
        self.ask(Message::Sync);
    }

    fn ask(&self, message: impl FnOnce(Sender<()>) -> Message) {
        let (answer, done) = channel();
        self.state.hurry.store(true, Ordering::Relaxed);
        if self.send(message(answer)) {
            // An error is a dead thread, which the next frame finds out about.
            let _ = done.recv();
        }
        self.state.hurry.store(false, Ordering::Relaxed);
    }
}

impl Drop for PresentThread {
    fn drop(&mut self) {
        self.state.hurry.store(true, Ordering::Relaxed);
        // Hanging up ends its loop.
        self.messages = None;
        if let Some(thread) = self.thread.take()
            && thread.join().is_err()
        {
            error!("the presenting thread panicked");
        }
    }
}

struct Presenter {
    device: wgpu::Device,
    queue: wgpu::Queue,
    surface: wgpu::Surface<'static>,
    present_mode: wgpu::PresentMode,
    blit: Blit,
    counters: Arc<Counters>,
    pacer: Pacer,
    state: Arc<State>,
    /// The surface had nothing to give when it was last asked, which took a second.
    stuck: bool,
}

impl Presenter {
    fn run(mut self, inbox: Receiver<Message>, release: Sender<usize>) {
        while let Ok(message) = inbox.recv() {
            match message {
                Message::Configure(configuration, answer) => {
                    if configuration.present_mode != self.present_mode {
                        std::thread::sleep(DRAIN);
                        self.present_mode = configuration.present_mode;
                    }
                    // Nobody else would survive the error.
                    let scope = self.device.push_error_scope(wgpu::ErrorFilter::Validation);
                    self.surface.configure(&self.device, &configuration);
                    match bevy::tasks::block_on(scope.pop()) {
                        None => self.state.outdated.store(false, Ordering::Relaxed),
                        Some(error) => {
                            warn!("the surface cannot be configured: {error}");
                            self.lose();
                        }
                    }
                    let _ = answer.send(());
                }
                Message::Sync(answer) => {
                    let _ = answer.send(());
                }
                Message::Present {
                    slot,
                    generated,
                    rendered,
                } => {
                    self.present(&generated, &rendered, || {
                        // Nobody is there any more to render into it.
                        let _ = release.send(slot);
                    });
                }
            }
        }
        // Whoever has the window next brings its own swapchain.
        std::thread::sleep(DRAIN);
    }

    /// Presents a set of frames. `release` is called once their textures may be written again.
    fn present(
        &mut self,
        generated: &[wgpu::TextureView],
        rendered: &wgpu::TextureView,
        release: impl FnOnce(),
    ) {
        let mut release = Some(release);
        let frames = generated.len() + 1;
        let mut due: Option<(Instant, Duration)> = None;
        for (index, frame) in generated.iter().chain([rendered]).enumerate() {
            // The rest of the set would fare no better, and come at the wrong time.
            let Some(surface_texture) = self.acquire() else {
                break;
            };
            // Recorded and submitted right away, before the GPU gets the next frame's work: there
            // is one queue, and a copy submitted after that would wait for all of it. Only the
            // presentation itself is held back.
            let submission = self.blit(&surface_texture, frame);
            // Whatever is rendered next goes to the GPU after the copy. Waiting for the last frame
            // to be presented as well would have the renderer run dry meanwhile.
            if index + 1 == frames
                && let Some(release) = release.take()
            {
                release();
            }
            match due {
                None => {
                    self.queue.present(surface_texture);
                    if frames > 1 {
                        // What counts is when the GPU is done, not when it was asked.
                        let _ = self.device.poll(wgpu::PollType::Wait {
                            submission_index: Some(submission),
                            timeout: Some(Duration::from_secs(1)),
                        });
                    }
                    let now = Instant::now();
                    due = Some((now, self.pacer.ready(now, frames)));
                }
                Some((start, apart)) => {
                    sleep_until(start + apart * index as u32);
                    self.queue.present(surface_texture);
                }
            }
            let is_generated = index < generated.len();
            trace!(
                "presented a {} frame",
                if is_generated {
                    "generated"
                } else {
                    "rendered"
                }
            );
            let counter = if is_generated {
                &self.counters.generated
            } else {
                &self.counters.rendered
            };
            counter.fetch_add(1, Ordering::Relaxed);
        }
        if let Some(release) = release {
            release();
        }
    }

    /// The surface's next texture, or `None` if there is none to be had for this frame.
    fn acquire(&mut self) -> Option<wgpu::SurfaceTexture> {
        use wgpu::CurrentSurfaceTexture as Current;
        if self.state.outdated.load(Ordering::Relaxed)
            || (self.stuck && self.state.hurry.load(Ordering::Relaxed))
        {
            return None;
        }
        self.stuck = false;
        match self.surface.get_current_texture() {
            // Some window systems never call a surface anything better than suboptimal; a window
            // that was resized says so itself.
            Current::Success(texture) | Current::Suboptimal(texture) => Some(texture),
            // Minimised, or a driver that is slow to give one back.
            Current::Occluded | Current::Timeout => {
                self.stuck = true;
                None
            }
            Current::Outdated => {
                debug!("the surface is outdated");
                self.state.outdated.store(true, Ordering::Relaxed);
                None
            }
            other => {
                warn!("no texture from the surface: {other:?}");
                self.lose();
                None
            }
        }
    }

    /// Nothing is presented any more, until the owner has brought another surface.
    fn lose(&self) {
        self.state.outdated.store(true, Ordering::Relaxed);
        self.state.lost.store(true, Ordering::Relaxed);
    }

    fn blit(&self, to: &wgpu::SurfaceTexture, from: &wgpu::TextureView) -> wgpu::SubmissionIndex {
        let view = to.texture.create_view(&wgpu::TextureViewDescriptor {
            format: Some(self.blit.format),
            ..Default::default()
        });
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("framegen_present"),
            layout: &self.blit.layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(from),
            }],
        });
        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("framegen_present"),
            });
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("framegen_present"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view,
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
        pass.set_pipeline(&self.blit.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.draw(0..3, 0..1);
        drop(pass);
        self.queue.submit([encoder.finish()])
    }
}

/// Copies a frame onto the surface.
struct Blit {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    /// What the surface's texture is seen as: sRGB, so that the frames, which are read as sRGB,
    /// come out as they went in.
    format: wgpu::TextureFormat,
}

impl Blit {
    fn new(device: &wgpu::Device, configuration: &wgpu::SurfaceConfiguration) -> Self {
        let format = configuration.format.add_srgb_suffix();
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("framegen_present"),
            source: wgpu::ShaderSource::Wgsl(include_str!("blit.wgsl").into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("framegen_present"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            }],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("framegen_present"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("framegen_present"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vertex"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fragment"),
                compilation_options: Default::default(),
                targets: &[Some(format.into())],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self {
            pipeline,
            layout,
            format,
        }
    }
}
