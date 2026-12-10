//! DLSS Super Resolution.

use std::sync::Arc;

use super::ngx::{Binding, Feature, Ngx, Parameters, transition};
use super::{ffi, params};
use crate::{FrameGenError, UpscalingQuality};

/// What [`DlssUpscaler`] reads and writes for one frame; as
/// [`FsrUpscaleInputs`](crate::fsr::FsrUpscaleInputs), but owned, because DirectX 12 runs it later.
#[derive(Clone, Debug)]
pub(crate) struct DlssUpscaleInputs {
    pub color: wgpu::Texture,
    pub depth: wgpu::Texture,
    pub motion_vectors: wgpu::Texture,
    pub output: wgpu::Texture,
    pub motion_vector_scale: [f32; 2],
    pub jitter: [f32; 2],
    pub delta_ms: f32,
    pub reset: bool,
}

/// DLSS Super Resolution for one view at one pair of resolutions.
pub(crate) struct DlssUpscaler {
    feature: Feature,
    render_size: [u32; 2],
    output_size: [u32; 2],
}

const WHAT: &str = "DLSS Super Resolution";

// `NVSDK_NGX_DLSS_Feature_Flags`.
const IS_HDR: i32 = 1 << 0;
const MOTION_VECTORS_LOW_RES: i32 = 1 << 1;
const DEPTH_INVERTED: i32 = 1 << 3;
const AUTO_EXPOSURE: i32 = 1 << 6;

/// `NVSDK_NGX_PerfQuality_Value`.
fn perf_quality(quality: UpscalingQuality) -> i32 {
    match quality {
        UpscalingQuality::Performance => 0,
        UpscalingQuality::Balanced => 1,
        UpscalingQuality::Quality => 2,
        UpscalingQuality::UltraPerformance => 3,
        UpscalingQuality::NativeAa => 5,
    }
}

impl DlssUpscaler {
    pub fn new(
        ngx: &Arc<Ngx>,
        quality: UpscalingQuality,
        output_size: [u32; 2],
    ) -> Result<Self, FrameGenError> {
        let perf_quality = perf_quality(quality);
        let render_size = if quality == UpscalingQuality::NativeAa {
            output_size
        } else {
            ngx.optimal_render_size(output_size, perf_quality)?
        };
        let feature = Feature::new(ngx, WHAT, ffi::FEATURE_SUPER_SAMPLING, |parameters| {
            parameters.set_u32(params::WIDTH, render_size[0]);
            parameters.set_u32(params::HEIGHT, render_size[1]);
            parameters.set_u32(params::OUT_WIDTH, output_size[0]);
            parameters.set_u32(params::OUT_HEIGHT, output_size[1]);
            parameters.set_i32(params::PERF_QUALITY, perf_quality);
            parameters.set_i32(
                params::CREATE_FLAGS,
                IS_HDR | MOTION_VECTORS_LOW_RES | DEPTH_INVERTED | AUTO_EXPOSURE,
            );
            parameters.set_i32(params::ENABLE_OUTPUT_SUBRECTS, 0);
        })?;
        Ok(Self {
            feature,
            render_size,
            output_size,
        })
    }

    pub fn render_size(&self) -> [u32; 2] {
        self.render_size
    }

    /// NVIDIA's recommendation: eight samples for every output pixel.
    pub fn jitter_phase_count(&self) -> u32 {
        let ratio = self.output_size[0] as f32 / self.render_size[0] as f32;
        (8.0 * ratio * ratio).ceil() as u32
    }

    /// Commands to submit before [`Self::evaluate`].
    pub fn prepare(&self, inputs: &DlssUpscaleInputs) -> wgpu::CommandBuffer {
        let mut encoder =
            self.feature
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("dlss_transitions"),
                });
        transition(
            &mut encoder,
            [&inputs.color, &inputs.depth, &inputs.motion_vectors],
            [&inputs.output],
        );
        encoder.finish()
    }

    /// Whether [`Self::evaluate`] executes right away, and so has to wait until everything before
    /// is submitted.
    pub fn executes(&self) -> bool {
        self.feature.executes()
    }

    /// Runs DLSS. On Vulkan, returns the commands to submit.
    pub fn evaluate(
        &mut self,
        inputs: &DlssUpscaleInputs,
    ) -> Result<Option<wgpu::CommandBuffer>, FrameGenError> {
        let render_size = self.render_size;
        self.feature.evaluate(
            WHAT,
            &[
                Binding::input(params::COLOR, &inputs.color),
                Binding::input(params::DEPTH, &inputs.depth),
                Binding::input(params::MOTION_VECTORS, &inputs.motion_vectors),
            ],
            |parameters: &mut Parameters| {
                parameters.set_f32(params::JITTER_X, inputs.jitter[0]);
                parameters.set_f32(params::JITTER_Y, inputs.jitter[1]);
                parameters.set_f32(params::SHARPNESS, 0.0);
                parameters.set_i32(params::RESET, i32::from(inputs.reset));
                parameters.set_f32(params::MV_SCALE_X, inputs.motion_vector_scale[0]);
                parameters.set_f32(params::MV_SCALE_Y, inputs.motion_vector_scale[1]);
                parameters.set_u32(params::RENDER_WIDTH, render_size[0]);
                parameters.set_u32(params::RENDER_HEIGHT, render_size[1]);
                parameters.set_f32(params::PRE_EXPOSURE, 1.0);
                parameters.set_f32(params::EXPOSURE_SCALE, 1.0);
                parameters.set_f32(params::FRAME_TIME, inputs.delta_ms);
            },
            vec![(
                Binding::output(params::OUTPUT, &inputs.output),
                Box::new(|_: &mut Parameters| {}),
            )],
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_quality_is_another_value() {
        let mut values = UpscalingQuality::ALL.map(perf_quality);
        values.sort_unstable();
        assert_eq!(values, [0, 1, 2, 3, 5]);
    }
}
