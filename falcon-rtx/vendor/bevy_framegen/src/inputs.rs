//! The render-resolution inputs both techniques read.

use std::sync::atomic::{AtomicBool, Ordering};

use bevy::camera::MainPassResolutionOverride;
use bevy::core_pipeline::prepass::{DepthPrepass, MotionVectorPrepass, ViewPrepassTextures};
use bevy::log::warn_once;
use bevy::prelude::*;
use bevy::render::renderer::{RenderContext, RenderDevice, ViewQuery};
use bevy::render::view::{ExtractedView, Msaa, ViewTarget};
use wgpu::TextureFormat::{R32Float, Rg16Float, Rgba16Float};

use crate::camera::CameraFrame;
use crate::textures::storage_texture;
use crate::upscaling::ExtractedUpscaling;

/// Colour, depth and motion vectors of a view, at exactly its render resolution.
#[derive(Component)]
pub(crate) struct ViewInputs {
    pub size: UVec2,
    /// Only for an upscaler; a frame generator takes the finished frame.
    pub color: Option<wgpu::Texture>,
    pub depth: wgpu::Texture,
    pub motion_vectors: wgpu::Texture,
    /// They hold the frame that is being rendered.
    filled: AtomicBool,
}

impl ViewInputs {
    /// Whether they hold the frame that is being rendered.
    pub fn filled(&self) -> bool {
        self.filled.load(Ordering::Relaxed)
    }
}

#[derive(Resource)]
pub(crate) struct InputsPipelines {
    all: wgpu::ComputePipeline,
    all_layout: wgpu::BindGroupLayout,
    geometry: wgpu::ComputePipeline,
    geometry_layout: wgpu::BindGroupLayout,
}

impl InputsPipelines {
    pub fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("framegen_inputs"),
            source: wgpu::ShaderSource::Wgsl(include_str!("inputs.wgsl").into()),
        });
        let texture = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let storage = |binding, format| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::StorageTexture {
                access: wgpu::StorageTextureAccess::WriteOnly,
                format,
                view_dimension: wgpu::TextureViewDimension::D2,
            },
            count: None,
        };
        let geometry_entries = [
            texture(1),
            texture(2),
            storage(4, R32Float),
            storage(5, Rg16Float),
        ];
        let color_entries = [texture(0), storage(3, Rgba16Float)];
        let build = |entries: &[wgpu::BindGroupLayoutEntry], entry_point| {
            let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("framegen_inputs"),
                entries,
            });
            let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("framegen_inputs"),
                bind_group_layouts: &[Some(&layout)],
                immediate_size: 0,
            });
            let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("framegen_inputs"),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry_point),
                compilation_options: default(),
                cache: None,
            });
            (pipeline, layout)
        };
        let (geometry, geometry_layout) = build(&geometry_entries, "copy_geometry");
        let (all, all_layout) = build(
            &[&geometry_entries[..], &color_entries].concat(),
            "copy_all",
        );
        Self {
            all,
            all_layout,
            geometry,
            geometry_layout,
        }
    }
}

/// Sizes [`ViewInputs`] to the resolution each view is rendered at.
#[allow(clippy::type_complexity)]
pub(crate) fn prepare_inputs(
    mut commands: Commands,
    device: Res<RenderDevice>,
    views: Query<
        (
            Entity,
            &ExtractedView,
            Option<&MainPassResolutionOverride>,
            Has<ExtractedUpscaling>,
            &Msaa,
            Has<DepthPrepass>,
            Has<MotionVectorPrepass>,
            Option<&ViewInputs>,
        ),
        With<CameraFrame>,
    >,
) {
    for (entity, view, resolution, upscaling, msaa, depth, motion_vectors, inputs) in &views {
        if let Some(inputs) = inputs {
            inputs.filled.store(false, Ordering::Relaxed);
        }
        if *msaa == Msaa::Off && !(depth && motion_vectors) {
            warn_once!(
                "no upscaling and no frame generation without DepthPrepass and MotionVectorPrepass \
                 on the camera"
            );
        }
        // Who reads them warns about MSAA.
        if *msaa != Msaa::Off || !depth || !motion_vectors {
            if inputs.is_some() {
                commands.entity(entity).remove::<ViewInputs>();
            }
            continue;
        }
        let size = resolution.map_or(view.viewport.zw(), |resolution| resolution.0);
        if size.min_element() == 0
            || inputs.is_some_and(|i| i.size == size && i.color.is_some() == upscaling)
        {
            continue;
        }
        let device = device.wgpu_device();
        let texture = |label, format| storage_texture(device, label, size.to_array(), format);
        commands.entity(entity).insert(ViewInputs {
            size,
            color: upscaling.then(|| texture("framegen_color", Rgba16Float)),
            depth: texture("framegen_depth", R32Float),
            motion_vectors: texture("framegen_motion_vectors", Rg16Float),
            filled: false.into(),
        });
    }
}

/// Fills [`ViewInputs`], after the main pass and before anything is post-processed.
pub(crate) fn copy_inputs(
    view: ViewQuery<(&ViewInputs, &ViewTarget, &ViewPrepassTextures)>,
    pipelines: Res<InputsPipelines>,
    mut ctx: RenderContext,
) {
    let (inputs, target, prepass) = view.into_inner();
    let (Some(depth), Some(motion)) = (&prepass.depth, &prepass.motion_vectors) else {
        return;
    };
    if prepass.size.width < inputs.size.x || prepass.size.height < inputs.size.y {
        return;
    }
    let depth = depth
        .texture
        .texture
        .create_view(&wgpu::TextureViewDescriptor {
            aspect: wgpu::TextureAspect::DepthOnly,
            ..default()
        });
    let out = |texture: &wgpu::Texture| texture.create_view(&default());
    let (depth_out, motion_out) = (out(&inputs.depth), out(&inputs.motion_vectors));
    let color_out = inputs.color.as_ref().map(out);
    let entry = |binding, view| wgpu::BindGroupEntry {
        binding,
        resource: wgpu::BindingResource::TextureView(view),
    };
    let mut entries = vec![
        entry(1, &depth),
        entry(2, &motion.texture.default_view),
        entry(4, &depth_out),
        entry(5, &motion_out),
    ];
    let (pipeline, layout) = match &color_out {
        Some(color_out) => {
            entries.push(entry(0, target.main_texture_view()));
            entries.push(entry(3, color_out));
            (&pipelines.all, &pipelines.all_layout)
        }
        None => (&pipelines.geometry, &pipelines.geometry_layout),
    };
    let group = ctx
        .render_device()
        .wgpu_device()
        .create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("framegen_inputs"),
            layout,
            entries: &entries,
        });
    let mut pass = ctx
        .command_encoder()
        .begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("framegen_inputs"),
            timestamp_writes: None,
        });
    pass.set_pipeline(pipeline);
    pass.set_bind_group(0, &group, &[]);
    pass.dispatch_workgroups(inputs.size.x.div_ceil(8), inputs.size.y.div_ceil(8), 1);
    inputs.filled.store(true, Ordering::Relaxed);
}
