//! DLSS Frame Generation.

use std::sync::Arc;

use bevy::math::{Mat4, Vec3, Vec4};

use super::ngx::{Binding, Feature, Ngx, Parameters, transition};
use super::{ffi, params};
use crate::FrameGenError;
use crate::camera::motion_vector_scale;
use crate::frame_generation::{GenerateInputs, View};

/// DLSS Frame Generation for one window at one pair of resolutions.
pub(crate) struct DlssFrameGenerator {
    feature: Feature,
    /// Outputs wgpu knows to hold something, see [`Self::generate`].
    seen: Vec<wgpu::Texture>,
}

const WHAT: &str = "DLSS Frame Generation";

/// `R8G8B8A8_UNORM`, the format of [`Frame`](crate::present::Frame): 37 for Vulkan, 28 for DXGI.
fn backbuffer_format(executes: bool) -> u32 {
    if executes { 28 } else { 37 }
}

/// The matrices NGX keeps pointers to until it is evaluated.
struct Matrices {
    view_to_clip: [f32; 16],
    clip_to_view: [f32; 16],
    clip_to_lens_clip: [f32; 16],
    clip_to_previous: [f32; 16],
    previous_to_clip: [f32; 16],
}

impl Matrices {
    /// NGX wants row-major matrices that row vectors are multiplied with from the left. That is
    /// glam's column-major memory layout for column vectors, number by number.
    fn new(view: &View, previous: &View) -> Self {
        let clip_from_world = view.clip_from_world();
        let previous = previous.clip_from_world();
        // Through the world in one step each way: the two are not numerically inverse to each
        // other, but the rounding of neither is added to the other's.
        let clip_to_previous = previous * clip_from_world.inverse();
        let previous_to_clip = clip_from_world * previous.inverse();
        let view_to_clip = view.clip_from_view;
        Self {
            view_to_clip: view_to_clip.to_cols_array(),
            clip_to_view: view_to_clip.inverse().to_cols_array(),
            clip_to_lens_clip: Mat4::IDENTITY.to_cols_array(),
            clip_to_previous: clip_to_previous.to_cols_array(),
            previous_to_clip: previous_to_clip.to_cols_array(),
        }
    }
}

impl DlssFrameGenerator {
    pub fn new(
        ngx: &Arc<Ngx>,
        render_size: [u32; 2],
        output_size: [u32; 2],
    ) -> Result<Self, FrameGenError> {
        let feature = Feature::new(ngx, WHAT, ffi::FEATURE_FRAME_GENERATION, |parameters| {
            parameters.set_u32(params::WIDTH, output_size[0]);
            parameters.set_u32(params::HEIGHT, output_size[1]);
            parameters.set_u32(
                params::FG_BACKBUFFER_FORMAT,
                backbuffer_format(ngx.executes()),
            );
            parameters.set_u32(params::FG_INTERNAL_WIDTH, render_size[0]);
            parameters.set_u32(params::FG_INTERNAL_HEIGHT, render_size[1]);
            parameters.set_u32(params::FG_DYNAMIC_RESOLUTION, 0);
        })?;
        Ok(Self {
            feature,
            seen: Vec::new(),
        })
    }

    /// Generates every output and submits that to the GPU.
    pub fn generate(
        &mut self,
        queue: &wgpu::Queue,
        inputs: &GenerateInputs,
    ) -> Result<(), FrameGenError> {
        let mut encoder =
            self.feature
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("dlss_transitions"),
                });
        // wgpu clears a texture before its first use. It does not see NGX write to it and would
        // clear away the first frame, so that it has to have happened before.
        for output in &inputs.outputs {
            if !self.seen.contains(output) {
                clear(&mut encoder, output);
                self.seen.push((*output).clone());
                // Windows that were resized leave theirs behind.
                if self.seen.len() > 32 {
                    self.seen.remove(0);
                }
            }
        }
        transition(
            &mut encoder,
            [inputs.color, inputs.depth, inputs.motion_vectors]
                .into_iter()
                .chain(inputs.hudless),
            inputs.outputs.iter().copied(),
        );
        let before = encoder.finish();
        let count = inputs.outputs.len() as u32;
        let matrices = Matrices::new(&inputs.view, &inputs.previous);
        let evaluations = inputs
            .outputs
            .iter()
            .enumerate()
            .map(|(index, output)| {
                let set: Box<dyn Fn(&mut Parameters)> = Box::new(move |parameters| {
                    parameters.set_u32(params::FG_MULTI_FRAME_INDEX, index as u32 + 1);
                });
                (Binding::output(params::FG_OUTPUT_INTERPOLATED, output), set)
            })
            .collect();
        let bindings = [
            Binding::input(params::FG_BACKBUFFER, inputs.color),
            Binding::input(params::FG_DEPTH, inputs.depth),
            Binding::input(params::FG_MVECS, inputs.motion_vectors),
            Binding::optional(params::FG_HUDLESS, inputs.hudless),
        ];
        let set = |parameters: &mut Parameters| {
            parameters.set_u32(params::FG_MULTI_FRAME_COUNT, count);
            set_frame(parameters, inputs, &matrices);
        };
        if self.feature.executes() {
            queue.submit([before]);
            self.feature.evaluate(WHAT, &bindings, set, evaluations)?;
        } else {
            let commands = self.feature.evaluate(WHAT, &bindings, set, evaluations)?;
            queue.submit([before].into_iter().chain(commands));
        }
        Ok(())
    }
}

fn set_frame(parameters: &mut Parameters, inputs: &GenerateInputs, matrices: &Matrices) {
    for (name, matrix) in [
        (params::FG_CAMERA_VIEW_TO_CLIP, &matrices.view_to_clip),
        (params::FG_CLIP_TO_CAMERA_VIEW, &matrices.clip_to_view),
        (params::FG_CLIP_TO_LENS_CLIP, &matrices.clip_to_lens_clip),
        (params::FG_CLIP_TO_PREV_CLIP, &matrices.clip_to_previous),
        (params::FG_PREV_CLIP_TO_CLIP, &matrices.previous_to_clip),
    ] {
        parameters.set_pointer(name, matrix.as_ptr().cast());
    }
    let size = inputs.render_size.as_vec2();
    let [scale_x, scale_y] = motion_vector_scale(inputs.render_size);
    let transform = inputs.view.world_from_view;
    let axis = |axis: Vec4| axis.truncate().normalize_or_zero();
    let vectors: [([&std::ffi::CStr; 3], Vec3); 4] = [
        (
            [
                params::FG_CAMERA_POS_X,
                params::FG_CAMERA_POS_Y,
                params::FG_CAMERA_POS_Z,
            ],
            transform.w_axis.truncate(),
        ),
        (
            [
                params::FG_CAMERA_UP_X,
                params::FG_CAMERA_UP_Y,
                params::FG_CAMERA_UP_Z,
            ],
            axis(transform.y_axis),
        ),
        (
            [
                params::FG_CAMERA_RIGHT_X,
                params::FG_CAMERA_RIGHT_Y,
                params::FG_CAMERA_RIGHT_Z,
            ],
            axis(transform.x_axis),
        ),
        (
            [
                params::FG_CAMERA_FWD_X,
                params::FG_CAMERA_FWD_Y,
                params::FG_CAMERA_FWD_Z,
            ],
            axis(-transform.z_axis),
        ),
    ];
    for (names, vector) in vectors {
        for (name, value) in names.into_iter().zip(vector.to_array()) {
            parameters.set_f32(name, value);
        }
    }
    for (name, value) in [
        // In clip space, which is two units wide and has Y up.
        (params::FG_JITTER_X, inputs.jitter[0] * 2.0 / size.x),
        (params::FG_JITTER_Y, inputs.jitter[1] * -2.0 / size.y),
        (params::FG_MVEC_SCALE_X, scale_x),
        (params::FG_MVEC_SCALE_Y, scale_y),
        (params::FG_CAMERA_PINHOLE_X, 0.0),
        (params::FG_CAMERA_PINHOLE_Y, 0.0),
        (params::FG_CAMERA_NEAR, inputs.camera.near),
        (params::FG_CAMERA_FAR, inputs.camera.far),
        (params::FG_CAMERA_FOV, inputs.camera.fov_y),
        (
            params::FG_CAMERA_ASPECT,
            inputs.output_size.x as f32 / inputs.output_size.y as f32,
        ),
        // Every motion vector is valid.
        (params::FG_MVEC_INVALID_VALUE, f32::MAX),
        (params::FG_MIN_OBJECT_SEPARATION, 40.0),
    ] {
        parameters.set_f32(name, value);
    }
    for (name, value) in [
        (params::FG_COLOR_BUFFERS_HDR, 0),
        (params::FG_DEPTH_INVERTED, 1),
        (params::FG_CAMERA_MOTION_INCLUDED, 1),
        (params::FG_RESET, u32::from(inputs.reset)),
        (params::FG_AUTOMODE_OVERRIDE_RESET, 0),
        (params::FG_NOT_RENDERING_GAME_FRAMES, 0),
        (params::FG_ORTHO_PROJECTION, 0),
        (params::FG_MVEC_DILATED, 0),
        (params::FG_MVEC_JITTERED, 0),
        (params::FG_MENU_DETECTION, 0),
        (params::FG_MVECS_WIDTH, inputs.render_size.x),
        (params::FG_MVECS_HEIGHT, inputs.render_size.y),
        (params::FG_DEPTH_WIDTH, inputs.render_size.x),
        (params::FG_DEPTH_HEIGHT, inputs.render_size.y),
        (params::FG_HUDLESS_WIDTH, inputs.output_size.x),
        (params::FG_HUDLESS_HEIGHT, inputs.output_size.y),
    ] {
        parameters.set_u32(name, value);
    }
    parameters.set_u64(params::FG_BACKBUFFER_FRAME_ID, inputs.frame_id);
}

fn clear(encoder: &mut wgpu::CommandEncoder, texture: &wgpu::Texture) {
    clear_to(encoder, texture, wgpu::Color::BLACK);
}

pub(super) fn clear_to(
    encoder: &mut wgpu::CommandEncoder,
    texture: &wgpu::Texture,
    color: wgpu::Color,
) {
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some("framegen_clear"),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: &view,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(color),
                store: wgpu::StoreOp::Store,
            },
        })],
        depth_stencil_attachment: None,
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::camera::{CameraProjection, PerspectiveProjection};

    #[test]
    fn matrices_take_a_point_back_to_where_it_was() {
        let projection = PerspectiveProjection::default().get_clip_from_view();
        let at = |x: f32, angle: f32| View {
            world_from_view: Mat4::from_translation(Vec3::new(x, 1.0, 5.0))
                * Mat4::from_rotation_y(angle),
            clip_from_view: projection,
        };
        let (view, previous) = (at(0.3, 0.05), at(0.0, 0.0));
        let matrices = Matrices::new(&view, &previous);
        let point = Vec4::new(0.7, 0.4, -3.0, 1.0);
        let clip = view.clip_from_world() * point;
        let expected = previous.clip_from_world() * point;
        // As NGX multiplies: a row vector times a row-major matrix.
        let multiply = |v: Vec4, m: &[f32; 16]| -> Vec4 {
            let v = v.to_array();
            let row = |c: usize| (0..4).map(|r| v[r] * m[r * 4 + c]).sum::<f32>();
            Vec4::new(row(0), row(1), row(2), row(3))
        };
        let got = multiply(clip, &matrices.clip_to_previous);
        assert!(
            (got - expected).length() < 1e-3,
            "{got} instead of {expected}"
        );
        let back = multiply(got, &matrices.previous_to_clip);
        assert!((back - clip).length() < 1e-3, "{back} instead of {clip}");
        let view_space = multiply(clip, &matrices.clip_to_view);
        let there = multiply(view_space, &matrices.view_to_clip);
        assert!((there - clip).length() < 1e-3);
    }
}
