//! The main pass of an upscaled view, as small as it is.
//!
//! [`MainPassResolutionOverride`] has Bevy draw the world into a corner of the full textures. Bevy 0.20
//! heeds it where it sets the viewport of a pass, and hardly anywhere else: shaders go by
//! `View::viewport`, which stays the full size, and so do light clusters, ambient occlusion and the
//! transmissive pass. What divides a fragment's position by it looks somewhere else in the picture: lights
//! go out, ambient occlusion and fog are off, what is transmissive is drawn outside of the corner.
//!
//! So an upscaled view is what it draws, for as long as the world is drawn:
//!
//! - Light clusters are laid over the corner (`prepare_lights` reads the [`ExtractedView`]).
//! - `View::viewport` is the corner in shaders. Bevy's post-processing after the upscaler does not read
//!   it, or brings a uniform of its own; only its `RenderDebugOverlay` does.
//! - The [`ExtractedCamera`] has the corner as its viewport until it is upscaled, which is what ambient
//!   occlusion and the transmissive pass go by. It is whole again first thing in
//!   [`FrameGenSystems::Upscale`](crate::FrameGenSystems::Upscale), so whatever runs before that set
//!   sees the corner.
//!
//! Only views this crate upscales: an override set by anything else is left as it is.

use bevy::camera::{MainPassResolutionOverride, Viewport};
use bevy::ecs::entity::EntityHashMap;
use bevy::prelude::*;
use bevy::render::camera::ExtractedCamera;
use bevy::render::render_resource::encase;
use bevy::render::renderer::{RenderQueue, ViewQuery};
use bevy::render::view::{
    ColorGrading, ExtractedView, ViewUniform, ViewUniformOffset, ViewUniforms,
};
use bevy::render::{Render, RenderSystems};

use crate::upscaling::ViewUpscaler;

pub(crate) fn add_systems(render_app: &mut SubApp) {
    render_app
        .init_resource::<FullViews>()
        .init_resource::<FullCameras>()
        .add_systems(
            Render,
            (
                // At the last frame's resolution: this frame's upscaler is not prepared yet, and the
                // view has to be whole again for that.
                shrink_views
                    .after(RenderSystems::ExtractCommands)
                    .before(RenderSystems::CreateViews),
                restore_views
                    .after(RenderSystems::CreateViews)
                    .before(RenderSystems::PrepareViews),
                shrink_cameras
                    .after(RenderSystems::PrepareViews)
                    .before(RenderSystems::Prepare),
                // They are written by now.
                shrink_uniforms.in_set(RenderSystems::PrepareResourcesFlush),
            ),
        );
}

/// The viewports of the views that are shrunk.
#[derive(Resource, Default)]
struct FullViews(EntityHashMap<UVec4>);

/// The viewports of the cameras that are shrunk, and their sizes.
#[derive(Resource, Default)]
pub(crate) struct FullCameras(EntityHashMap<(Option<Viewport>, Option<UVec2>)>);

fn shrink_views(
    mut full: ResMut<FullViews>,
    mut views: Query<(Entity, &mut ExtractedView, &MainPassResolutionOverride), With<ViewUpscaler>>,
) {
    full.0.clear();
    for (entity, mut view, resolution) in &mut views {
        full.0.insert(entity, view.viewport);
        view.viewport.z = resolution.0.x;
        view.viewport.w = resolution.0.y;
    }
}

fn restore_views(mut full: ResMut<FullViews>, mut views: Query<&mut ExtractedView>) {
    for (entity, viewport) in full.0.drain() {
        if let Ok(mut view) = views.get_mut(entity) {
            view.viewport = viewport;
        }
    }
}

fn shrink_cameras(
    mut full: ResMut<FullCameras>,
    mut cameras: Query<
        (Entity, &mut ExtractedCamera, &MainPassResolutionOverride),
        With<ViewUpscaler>,
    >,
) {
    full.0.clear();
    for (entity, mut camera, resolution) in &mut cameras {
        let drawn = Viewport {
            physical_size: resolution.0,
            ..camera.viewport.clone().unwrap_or_default()
        };
        let viewport = camera.viewport.replace(drawn);
        let size = camera.physical_viewport_size.replace(resolution.0);
        full.0.insert(entity, (viewport, size));
    }
}

pub(crate) fn restore_camera(
    mut full: ResMut<FullCameras>,
    view: ViewQuery<(Entity, &mut ExtractedCamera)>,
) {
    let (entity, mut camera) = view.into_inner();
    if let Some((viewport, size)) = full.0.remove(&entity) {
        camera.viewport = viewport;
        camera.physical_viewport_size = size;
    }
}

fn shrink_uniforms(
    uniforms: Res<ViewUniforms>,
    queue: Res<RenderQueue>,
    views: Query<
        (
            &ViewUniformOffset,
            &ExtractedView,
            &MainPassResolutionOverride,
        ),
        With<ViewUpscaler>,
    >,
    mut field: Local<Option<u64>>,
) {
    let Some(buffer) = uniforms.uniforms.buffer() else {
        return;
    };
    for (offset, view, resolution) in &views {
        let [x, y, ..] = view.viewport.as_vec4().to_array();
        let drawn = [x, y, resolution.0.x as f32, resolution.0.y as f32];
        let field = *field.get_or_insert_with(viewport_offset);
        queue.write_buffer(
            buffer,
            u64::from(offset.offset) + field,
            bytemuck::cast_slice(&drawn),
        );
    }
}

/// Where `viewport` is in a [`ViewUniform`] on the GPU, in bytes. Found rather than counted: another
/// Bevy may have something else in front of it.
fn viewport_offset() -> u64 {
    const MARK: [f32; 4] = [16_777_213.0; 4];
    let uniform = ViewUniform {
        clip_from_world: Mat4::ZERO,
        unjittered_clip_from_world: Mat4::ZERO,
        world_from_clip: Mat4::ZERO,
        world_from_view: Mat4::ZERO,
        view_from_world: Mat4::ZERO,
        clip_from_view: Mat4::ZERO,
        view_from_clip: Mat4::ZERO,
        world_position: Vec3::ZERO,
        exposure: 0.0,
        viewport: MARK.into(),
        main_pass_viewport: Vec4::ZERO,
        frustum: [Vec4::ZERO; 6],
        lod_view_world_position: Vec3::ZERO,
        color_grading: ColorGrading::default().into(),
        mip_bias: 0.0,
        frame_count: 0,
    };
    let mut buffer = encase::UniformBuffer::new(Vec::<u8>::new());
    buffer.write(&uniform).expect("a uniform can be encoded");
    let mark: &[u8] = bytemuck::cast_slice(&MARK);
    buffer
        .into_inner()
        .windows(mark.len())
        .position(|bytes| bytes == mark)
        .expect("it was just written") as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_viewport_is_found_in_the_uniform() {
        // Seven matrices and a vector.
        assert_eq!(viewport_offset(), 7 * 64 + 16);
    }
}
