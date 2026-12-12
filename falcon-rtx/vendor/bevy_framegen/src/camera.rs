//! What upscalers and frame generators need to know about a camera.

use bevy::prelude::*;

use crate::halton;

/// The camera of one frame.
#[derive(Component, Clone, Copy, Debug)]
pub(crate) struct CameraFrame {
    pub near: f32,
    pub far: f32,
    pub fov_y: f32,
    /// Milliseconds since the last frame.
    pub delta_ms: f32,
}

impl CameraFrame {
    /// `None` for anything but a perspective camera: both techniques reconstruct a perspective.
    pub fn new(projection: &Projection, delta: std::time::Duration) -> Option<Self> {
        let Projection::Perspective(perspective) = projection else {
            return None;
        };
        Some(Self {
            near: perspective.near,
            far: perspective.far.max(perspective.near * 2.0),
            fov_y: perspective.fov,
            // A hitch is not a frame rate.
            delta_ms: (delta.as_secs_f32() * 1000.0).clamp(0.1, 100.0),
        })
    }
}

/// The sub-pixel offset of the camera in `frame`, in pixels of the render resolution, from a Halton
/// sequence that repeats after `phases` frames.
pub fn jitter(frame: u32, phases: u32) -> [f32; 2] {
    let index = frame % phases.max(1) + 1;
    [halton(index, 2) - 0.5, halton(index, 3) - 0.5]
}

/// Motion vectors as Bevy's prepass writes them — how far a pixel came, in texture coordinates —
/// times this are what the techniques want: the way back to the previous frame, in pixels.
#[cfg_attr(not(any(feature = "fsr", dlss)), allow(dead_code))]
pub(crate) fn motion_vector_scale(render_size: UVec2) -> [f32; 2] {
    (-render_size.as_vec2()).to_array()
}

/// Puts off rebuilding something expensive while its size keeps changing.
///
/// Dragging a window edge changes its size every frame; compiling a dozen pipelines each time would
/// freeze the window. The first build is immediate.
#[derive(Default, Debug)]
pub(crate) struct ResizeGate {
    wanted: Option<(UVec2, UVec2)>,
    frames: u32,
}

impl ResizeGate {
    const STABLE_FRAMES: u32 = 12;

    /// Whether something built for `built` may be rebuilt for `wanted` now.
    pub fn may_build(&mut self, built: Option<(UVec2, UVec2)>, wanted: (UVec2, UVec2)) -> bool {
        if self.wanted == Some(wanted) {
            self.frames = self.frames.saturating_add(1);
        } else {
            let first = self.wanted.is_none() && built.is_none();
            self.wanted = Some(wanted);
            self.frames = if first { Self::STABLE_FRAMES } else { 0 };
        }
        self.frames >= Self::STABLE_FRAMES
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jitter_stays_within_a_pixel_and_averages_out() {
        let phases = 32;
        let offsets: Vec<Vec2> = (0..phases).map(|n| jitter(n, phases).into()).collect();
        assert!(offsets.iter().all(|o| o.abs().max_element() <= 0.5));
        let mean = offsets.iter().sum::<Vec2>() / phases as f32;
        assert!(mean.length() < 0.03, "{mean}");
        assert_eq!(jitter(0, phases), jitter(phases, phases));
    }

    #[test]
    fn jitter_survives_no_phases() {
        assert_eq!(jitter(7, 0), jitter(0, 1));
    }

    #[test]
    fn the_first_build_is_immediate_and_later_ones_wait() {
        let a = (UVec2::splat(8), UVec2::splat(16));
        let b = (UVec2::splat(9), UVec2::splat(18));
        let mut gate = ResizeGate::default();
        assert!(gate.may_build(None, a));
        for _ in 0..ResizeGate::STABLE_FRAMES {
            assert!(!gate.may_build(Some(a), b));
        }
        assert!(gate.may_build(Some(a), b));
        // A size that keeps changing never gets there.
        for n in 0..100 {
            let moving = (UVec2::splat(n), UVec2::splat(n * 2));
            assert!(!gate.may_build(Some(a), moving));
        }
    }

    #[test]
    fn only_perspectives() {
        let delta = std::time::Duration::from_millis(16);
        let perspective = Projection::Perspective(PerspectiveProjection::default());
        assert!(CameraFrame::new(&perspective, delta).is_some());
        let orthographic = Projection::Orthographic(OrthographicProjection::default_3d());
        assert!(CameraFrame::new(&orthographic, delta).is_none());
    }
}
