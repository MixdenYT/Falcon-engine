//! Presentation: more frames than Bevy renders.
//!
//! Bevy presents what it rendered, once. To put frames in between, the window's surface is taken
//! over for as long as a camera generates frames for it: Bevy renders into a texture instead, and a
//! thread ([`thread`]) presents that and what was generated from it, at the right times.
//!
//! Bevy creates a surface for every window that has a `RawHandleWrapper` in the render world, and
//! renders to whatever texture view an `ExtractedWindow` names. Both are public, which is all this
//! needs: take the handle away, name another view.

pub(crate) mod pacing;
pub(crate) mod thread;

use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bevy::camera::NormalizedRenderTarget;
use bevy::ecs::entity::EntityHashSet;
use bevy::log::{debug, error, info, warn};
use bevy::prelude::*;
use bevy::render::camera::ExtractedCamera;
use bevy::render::renderer::{RenderAdapter, RenderDevice, RenderInstance, RenderQueue};
use bevy::render::sync_world::MainEntity;
use bevy::render::view::{ExtractedWindow, SurfaceData, ViewTarget, ViewTargetAttachments};
use bevy::window::{CompositeAlphaMode, PresentMode, RawHandleWrapper};
use wgpu::TextureFormat::{Rgba8Unorm, Rgba8UnormSrgb};

use crate::FrameGenError;
use crate::frame_generation::{ExtractedFrameGeneration, WindowGenerator};
use thread::{Counters, Message, PresentThread};

/// Frames of a window in flight: one on its way to the screen, one being rendered. With several
/// generated ones the first is on its way for most of a frame, and the renderer would wait for it.
fn slots(generated: usize) -> usize {
    if generated > 1 { 3 } else { 2 }
}

/// What cameras that generate frames draw their windows as.
pub(crate) const FRAME_VIEW_FORMAT: wgpu::TextureFormat = Rgba8UnormSrgb;

/// Presented and generated frames, shared with the main world.
#[derive(Resource, Clone, Default)]
pub(crate) struct SharedCounters(pub Arc<Counters>);

/// A window is closed in the next frame.
#[derive(Resource, Default)]
pub(crate) struct WindowCloses(pub bool);

/// A texture of display-encoded colours, also seen as sRGB.
#[derive(Clone)]
pub(crate) struct Frame {
    pub texture: wgpu::Texture,
    /// As linear colours, to render into and to sample.
    pub srgb: wgpu::TextureView,
}

impl Frame {
    pub fn new(device: &wgpu::Device, label: &str, size: UVec2) -> Self {
        use wgpu::TextureUsages as U;
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width: size.x,
                height: size.y,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: Rgba8Unorm,
            usage: U::RENDER_ATTACHMENT
                | U::TEXTURE_BINDING
                | U::STORAGE_BINDING
                | U::COPY_SRC
                | U::COPY_DST,
            view_formats: &[FRAME_VIEW_FORMAT],
        });
        let srgb = texture.create_view(&wgpu::TextureViewDescriptor {
            format: Some(FRAME_VIEW_FORMAT),
            // sRGB formats have no storage, the view must not claim to.
            usage: Some(U::RENDER_ATTACHMENT | U::TEXTURE_BINDING),
            ..default()
        });
        Self { texture, srgb }
    }
}

/// What a frame is rendered into and generated from.
struct Slot {
    rendered: Frame,
    generated: Vec<Frame>,
}

/// A window whose surface was taken over. On its render world entity.
#[derive(Component)]
pub(crate) struct WindowPresenter {
    // Dropped before the handle: the surface must not outlive the window.
    thread: Mutex<PresentThread>,
    configuration: wgpu::SurfaceConfiguration,
    present_modes: Vec<wgpu::PresentMode>,
    slots: Vec<Slot>,
    free: Vec<usize>,
    /// The slot this frame is rendered into.
    current: Option<usize>,
    /// The thread died, no slot comes back any more.
    gone: bool,
    size: UVec2,
    /// Since when it has its surface.
    since: Instant,
    handle: RawHandleWrapper,
}

/// The window's surface could not be taken over; not tried again.
#[derive(Component)]
pub(crate) struct TakeoverFailed;

impl WindowPresenter {
    fn new(
        world: &World,
        window: &ExtractedWindow,
        handle: RawHandleWrapper,
    ) -> Result<Self, FrameGenError> {
        let device = world.resource::<RenderDevice>().wgpu_device().clone();
        let queue: wgpu::Queue = (**world.resource::<RenderQueue>()).clone();
        let adapter = world.resource::<RenderAdapter>();
        let target = wgpu::SurfaceTargetUnsafe::RawHandle {
            raw_display_handle: Some(handle.get_display_handle()),
            raw_window_handle: handle.get_window_handle(),
        };
        // SAFETY: the wrapper keeps the window alive, and is dropped after the surface.
        let surface = unsafe {
            world
                .resource::<RenderInstance>()
                .create_surface_unsafe(target)
        }
        .map_err(|error| FrameGenError::Surface(error.to_string()))?;
        let capabilities = surface.get_capabilities(adapter);
        let format = capabilities
            .formats
            .iter()
            .copied()
            .find(wgpu::TextureFormat::is_srgb)
            .or(capabilities.formats.first().copied())
            .ok_or_else(|| FrameGenError::Surface("no formats".into()))?;
        let configuration = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            color_space: wgpu::SurfaceColorSpace::Auto,
            width: window.physical_width,
            height: window.physical_height,
            present_mode: present_mode(window.present_mode, &capabilities.present_modes),
            // One more than without generated frames: there are more frames.
            desired_maximum_frame_latency: window
                .desired_maximum_frame_latency
                .map_or(2, std::num::NonZero::get)
                + 1,
            alpha_mode: alpha_mode(window.alpha_mode),
            view_formats: if format.is_srgb() {
                vec![]
            } else {
                vec![format.add_srgb_suffix()]
            },
        };
        // Caught: nobody else would survive it, while Bevy may still be able to present.
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        surface.configure(&device, &configuration);
        if let Some(error) = bevy::tasks::block_on(scope.pop()) {
            return Err(FrameGenError::Surface(error.to_string()));
        }
        let counters = world.resource::<SharedCounters>().0.clone();
        let thread = PresentThread::spawn(device, queue, surface, configuration.clone(), counters)
            .map_err(|error| FrameGenError::Surface(error.to_string()))?;
        Ok(Self {
            thread: Mutex::new(thread),
            configuration,
            present_modes: capabilities.present_modes,
            slots: Vec::new(),
            free: Vec::new(),
            current: None,
            gone: false,
            size: UVec2::ZERO,
            since: Instant::now(),
            handle,
        })
    }

    /// Waits until nothing is presented any more.
    pub fn sync(&mut self) {
        self.thread().sync();
    }

    /// Whether the surface has to be configured for `window`.
    fn has_to_configure(&mut self, window: &ExtractedWindow) -> bool {
        !minimised(window)
            && !self.thread().lost()
            && (window.size_changed || window.present_mode_changed || self.thread().outdated())
    }

    fn thread(&mut self) -> &mut PresentThread {
        self.thread.get_mut().unwrap_or_else(|e| e.into_inner())
    }

    /// Takes back every slot the thread is done with; waits for one if there is none.
    fn collect_slots(&mut self) {
        let thread = self.thread.get_mut().unwrap_or_else(|e| e.into_inner());
        self.gone |= !collect(&thread.free, &mut self.free);
        let slots = self.slots.len();
        self.free.retain(|slot| *slot < slots);
    }

    /// Makes slots for frames of `size` with `generated` frames before each.
    fn ensure_slots(&mut self, device: &wgpu::Device, size: UVec2, generated: usize) {
        let slots = slots(generated);
        if self.size != size || self.slots.len() != slots {
            // The thread may still hold views of the old ones, which keep them alive. Numbers it
            // hands back for them are waited for here, or a new slot would count as free twice.
            let mut busy = self.slots.len() - self.free.len() - usize::from(self.current.is_some());
            while busy > 0
                && let Ok(_) = self.thread().free.recv_timeout(Duration::from_secs(2))
            {
                busy -= 1;
            }
            self.size = size;
            self.slots = (0..slots)
                .map(|_| Slot {
                    rendered: Frame::new(device, "framegen_rendered", size),
                    generated: Vec::new(),
                })
                .collect();
            self.free = (0..slots).collect();
            self.current = None;
        }
        for slot in &mut self.slots {
            while slot.generated.len() < generated {
                slot.generated
                    .push(Frame::new(device, "framegen_generated", size));
            }
        }
    }

    /// The frame being rendered, and the frames there is room to generate before it.
    pub fn current(&self) -> Option<(&Frame, &[Frame])> {
        let slot = &self.slots[self.current?];
        Some((&slot.rendered, &slot.generated))
    }

    /// Hands the current frame and the first `generated` generated ones to the thread. `false` if
    /// the thread is gone.
    pub fn present(&mut self, generated: usize) -> bool {
        let Some(index) = self.current.take() else {
            return !self.gone;
        };
        let slot = &self.slots[index];
        let message = Message::Present {
            slot: index,
            generated: slot.generated[..generated]
                .iter()
                .map(|frame| frame.srgb.clone())
                .collect(),
            rendered: slot.rendered.srgb.clone(),
        };
        self.thread().send(message)
    }
}

/// Moves what comes back to `free`; waits for something if that leaves nothing. `false` if nothing
/// ever comes back again.
fn collect(returned: &Receiver<usize>, free: &mut Vec<usize>) -> bool {
    free.extend(returned.try_iter());
    if !free.is_empty() {
        return true;
    }
    // This is what keeps the renderer from running ahead of the screen. Longer than a present takes,
    // even in a window nobody looks at, and the frame is dropped.
    match returned.recv_timeout(Duration::from_secs(1)) {
        Ok(slot) => free.push(slot),
        Err(RecvTimeoutError::Timeout) => debug!("no free frame"),
        Err(RecvTimeoutError::Disconnected) => return false,
    }
    true
}

/// Takes over the windows frames are generated for, and gives back the others.
///
/// Before Bevy creates surfaces, so that it never has one for a window that is taken.
pub(crate) fn take_over_windows(
    world: &mut World,
    cameras: &mut QueryState<&ExtractedFrameGeneration>,
    windows: &mut QueryState<(
        Entity,
        &MainEntity,
        Option<&ExtractedWindow>,
        Option<&mut WindowPresenter>,
        Has<TakeoverFailed>,
    )>,
) {
    // Whether the camera renders does not matter: it does not while its window is minimised, which
    // is no reason to start over afterwards.
    let wanted: EntityHashSet = cameras
        .iter(world)
        .filter_map(|generation| generation.window)
        .collect();
    let (mut take, mut give_back, mut close) = (Vec::new(), Vec::new(), Vec::new());
    let (mut lost, mut forgive) = (Vec::new(), Vec::new());
    for (entity, main, window, presenter, failed) in windows.iter_mut(world) {
        let wanted = wanted.contains(&main.id());
        match (window, presenter) {
            (Some(window), None) if wanted && !failed && !minimised(window) => take.push(entity),
            (Some(_), Some(_)) if !wanted => give_back.push(entity),
            (Some(window), Some(mut presenter)) => {
                if presenter.thread().lost() && !minimised(window) {
                    lost.push(entity);
                }
            }
            (None, Some(_)) => close.push(entity),
            _ => {}
        }
        if failed && (!wanted || window.is_none()) {
            forgive.push(entity);
        }
    }
    for entity in forgive {
        world.entity_mut(entity).remove::<TakeoverFailed>();
    }
    let mut taken = world.query::<(&ExtractedWindow, &mut WindowPresenter)>();
    let reconfigure = taken
        .iter_mut(world)
        .any(|(window, mut presenter)| presenter.has_to_configure(window));
    // Surfaces are configured below or by Bevy right after this system, which fails while a
    // presenting thread submits work.
    let mut bevys =
        world.query_filtered::<(&ExtractedWindow, Has<SurfaceData>), Without<WindowPresenter>>();
    let bevy_configures = bevys.iter(world).any(|(window, has_surface)| {
        !has_surface || window.size_changed || window.present_mode_changed
    });
    if reconfigure
        || bevy_configures
        || [&take, &give_back, &close, &lost]
            .iter()
            .any(|windows| !windows.is_empty())
    {
        let mut presenters = world.query::<&mut WindowPresenter>();
        for mut presenter in presenters.iter_mut(world) {
            presenter.sync();
        }
    }
    for entity in close {
        world
            .entity_mut(entity)
            .remove::<(WindowPresenter, WindowGenerator)>();
    }
    for entity in lost {
        replace_surface(world, entity);
    }
    for entity in give_back {
        release(world, entity);
        info!("frame generation is off, Bevy presents again");
    }
    for entity in take {
        take_over(world, entity);
    }
    if !reconfigure {
        return;
    }
    for (window, mut presenter) in taken.iter_mut(world) {
        if !presenter.has_to_configure(window) {
            continue;
        }
        presenter.configuration.width = window.physical_width;
        presenter.configuration.height = window.physical_height;
        presenter.configuration.present_mode =
            present_mode(window.present_mode, &presenter.present_modes);
        let configuration = presenter.configuration.clone();
        presenter.thread().configure(configuration);
    }
}

/// Whether nothing of a window is to be seen: winit gives it no size then, which Bevy makes one
/// pixel. There are no surfaces of that size everywhere.
fn minimised(window: &ExtractedWindow) -> bool {
    window.physical_width <= 1 && window.physical_height <= 1
}

/// Gives a window whose surface was lost another one, and gives up if that does not last.
fn replace_surface(world: &mut World, entity: Entity) {
    let Some(presenter) = world.entity(entity).get::<WindowPresenter>() else {
        return;
    };
    if presenter.since.elapsed() < Duration::from_secs(2) {
        abandon(world, entity);
        return;
    }
    let handle = presenter.handle.clone();
    // Ends the thread and the surface, before there is a new one.
    world
        .entity_mut(entity)
        .remove::<WindowPresenter>()
        .insert(handle);
    take_over(world, entity);
}

fn take_over(world: &mut World, entity: Entity) {
    let mut entity_mut = world.entity_mut(entity);
    let Some(handle) = entity_mut.take::<RawHandleWrapper>() else {
        return;
    };
    let Some(mut window) = entity_mut.take::<ExtractedWindow>() else {
        return;
    };
    let surface = entity_mut.take::<SurfaceData>();
    // Two swapchains cannot share a window: Bevy's has to go first. DirectX 12 keeps it, and refuses
    // another, as long as anything sees one of its textures, be it what the last frame drew to or
    // work the GPU has not done yet.
    window.swap_chain_texture_view = None;
    window.swap_chain_texture = None;
    drop_window_views(world);
    let _ = world
        .resource::<RenderDevice>()
        .wgpu_device()
        .poll(wgpu::PollType::wait_indefinitely());
    drop(surface);
    let presenter = WindowPresenter::new(world, &window, handle.clone());
    let mut entity_mut = world.entity_mut(entity);
    entity_mut.insert(window);
    match presenter {
        Ok(presenter) => {
            info!(
                "frame generation presents to a {}x{} window, {:?}",
                presenter.configuration.width,
                presenter.configuration.height,
                presenter.configuration.present_mode
            );
            entity_mut
                .insert(presenter)
                .insert_if_new(WindowGenerator::default());
        }
        Err(error) => {
            error!("frame generation is off: {error}");
            entity_mut
                .remove::<WindowGenerator>()
                .insert((handle, TakeoverFailed));
        }
    }
}

/// Drops what Bevy still has of the last frame's window textures. It is all made anew every frame.
pub(crate) fn drop_window_views(world: &mut World) {
    if let Some(mut attachments) = world.get_resource_mut::<ViewTargetAttachments>() {
        attachments.clear();
    }
    let mut targets = world.query_filtered::<(Entity, &ExtractedCamera), With<ViewTarget>>();
    let targets: Vec<Entity> = targets
        .iter(world)
        .filter(|(_, camera)| matches!(camera.target, Some(NormalizedRenderTarget::Window(_))))
        .map(|(entity, _)| entity)
        .collect();
    for entity in targets {
        world.entity_mut(entity).remove::<ViewTarget>();
    }
}

/// Stops presenting and lets Bevy have the window again.
pub(crate) fn release(world: &mut World, entity: Entity) {
    let mut entity_mut = world.entity_mut(entity);
    if let Some(mut window) = entity_mut.get_mut::<ExtractedWindow>() {
        window.swap_chain_texture_view = None;
        window.swap_chain_texture_format = None;
        window.swap_chain_texture_view_format = None;
    }
    entity_mut.remove::<WindowGenerator>();
    if let Some(presenter) = entity_mut.take::<WindowPresenter>() {
        let handle = presenter.handle.clone();
        // Ends the thread and the surface, before there is a new one.
        drop(presenter);
        entity_mut.insert(handle);
    }
}

/// Gives every taken window something to render into.
pub(crate) fn acquire_frames(
    device: Res<RenderDevice>,
    cameras: Query<(&ExtractedFrameGeneration, &ExtractedCamera)>,
    mut windows: Query<(&MainEntity, &mut ExtractedWindow, &mut WindowPresenter)>,
) {
    for (main, mut window, mut presenter) in &mut windows {
        if minimised(&window) {
            continue;
        }
        let generated = cameras
            .iter()
            .filter(|(_, camera)| is_window(camera, main))
            .map(|(generation, _)| generation.generated_frames())
            .max()
            .unwrap_or(0);
        let size = UVec2::new(window.physical_width, window.physical_height);
        presenter.ensure_slots(device.wgpu_device(), size, generated);
        if presenter.current.is_none() {
            presenter.collect_slots();
            presenter.current = presenter.free.pop();
        }
        let view = presenter.current().map(|(frame, _)| frame.srgb.clone());
        window.swap_chain_texture_view = view.map(Into::into);
        window.swap_chain_texture_format = Some(Rgba8Unorm);
        window.swap_chain_texture_view_format = Some(FRAME_VIEW_FORMAT);
    }
}

pub(crate) fn is_window(camera: &ExtractedCamera, window: &MainEntity) -> bool {
    matches!(
        &camera.target,
        Some(NormalizedRenderTarget::Window(target)) if target.entity() == window.id()
    )
}

/// Drops everything that presents to a window, Bevy's surfaces too, which are all of another device.
/// Bevy makes new ones.
pub(crate) fn forget_surfaces(world: &mut World) {
    let mut presented =
        world.query_filtered::<Entity, Or<(With<ExtractedWindow>, With<WindowPresenter>)>>();
    let presented: Vec<Entity> = presented.iter(world).collect();
    for entity in presented {
        release(world, entity);
        let mut entity = world.entity_mut(entity);
        if let Some(mut window) = entity.get_mut::<ExtractedWindow>() {
            window.swap_chain_texture = None;
        }
        entity.remove::<(SurfaceData, TakeoverFailed)>();
    }
    drop_window_views(world);
}

/// Gives up on windows whose thread died, so that Bevy presents again.
pub(crate) fn abandon(world: &mut World, entity: Entity) {
    warn!("the window can no longer be presented, frame generation is off");
    release(world, entity);
    world.entity_mut(entity).insert(TakeoverFailed);
}

/// The mode itself where the surface has it, otherwise the closest that always works.
fn present_mode(wanted: PresentMode, available: &[wgpu::PresentMode]) -> wgpu::PresentMode {
    let (exact, fallback) = match wanted {
        PresentMode::Fifo => (wgpu::PresentMode::Fifo, wgpu::PresentMode::Fifo),
        PresentMode::FifoRelaxed => (wgpu::PresentMode::FifoRelaxed, wgpu::PresentMode::Fifo),
        PresentMode::Mailbox => (wgpu::PresentMode::Mailbox, wgpu::PresentMode::AutoNoVsync),
        PresentMode::Immediate => (wgpu::PresentMode::Immediate, wgpu::PresentMode::AutoNoVsync),
        PresentMode::AutoVsync => return wgpu::PresentMode::AutoVsync,
        PresentMode::AutoNoVsync => return wgpu::PresentMode::AutoNoVsync,
    };
    if available.contains(&exact) {
        exact
    } else {
        fallback
    }
}

fn alpha_mode(mode: CompositeAlphaMode) -> wgpu::CompositeAlphaMode {
    match mode {
        CompositeAlphaMode::Auto => wgpu::CompositeAlphaMode::Auto,
        CompositeAlphaMode::Opaque => wgpu::CompositeAlphaMode::Opaque,
        CompositeAlphaMode::PreMultiplied => wgpu::CompositeAlphaMode::PreMultiplied,
        CompositeAlphaMode::PostMultiplied => wgpu::CompositeAlphaMode::PostMultiplied,
        CompositeAlphaMode::Inherit => wgpu::CompositeAlphaMode::Inherit,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dead_thread_is_noticed() {
        let (release, returned) = std::sync::mpsc::channel();
        let mut free = Vec::new();
        release.send(1).unwrap();
        assert!(collect(&returned, &mut free));
        assert_eq!(free, [1]);
        // Slow is not dead.
        free.clear();
        assert!(collect(&returned, &mut free));
        assert!(free.is_empty());
        // What it was done with before it died is as good as ever.
        release.send(0).unwrap();
        drop(release);
        assert!(collect(&returned, &mut free));
        assert_eq!(free, [0]);
        free.clear();
        assert!(!collect(&returned, &mut free));
    }

    #[test]
    fn a_missing_present_mode_is_replaced() {
        let fifo_only = [wgpu::PresentMode::Fifo];
        assert_eq!(
            present_mode(PresentMode::Mailbox, &fifo_only),
            wgpu::PresentMode::AutoNoVsync
        );
        assert_eq!(
            present_mode(PresentMode::FifoRelaxed, &fifo_only),
            wgpu::PresentMode::Fifo
        );
        assert_eq!(
            present_mode(
                PresentMode::Mailbox,
                &[wgpu::PresentMode::Fifo, wgpu::PresentMode::Mailbox]
            ),
            wgpu::PresentMode::Mailbox
        );
    }
}
