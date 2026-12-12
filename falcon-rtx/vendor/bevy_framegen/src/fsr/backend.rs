//! The wgpu backend of sp-fidelity's effects: an implementation of [`FfxInterface`].
//!
//! Taken from sp-fidelity-wgpu 0.3.3 (<https://github.com/stevepryde/sp-fidelity>), MIT License,
//! Copyright (c) 2026 Steve Pryde; the licence text is in `THIRD_PARTY_LICENSES.md`. Changes:
//!
//! - [`naga_workarounds`] rewrites what naga compiles to nothing on Vulkan (a panic) and to invalid
//!   HLSL on DirectX 12: without it the upscaler runs on neither.
//! - What this crate has no use for is gone: the reflections denoiser, indirect dispatches, job
//!   observers, pass timestamps, readback and the presentation adapter.
//!
//! Drop it for the crate again once that compiles there on its own.
#![allow(clippy::all)]

use sp_fidelity::blob_accessors::ffx_get_permutation_blob_by_index;
use sp_fidelity::error::*;
use sp_fidelity::frameinterpolation::FfxFrameInterpolationPass;
use sp_fidelity::interface::*;
use sp_fidelity::shaders::*;
use sp_fidelity::types::*;
use std::cell::RefCell;
use std::collections::HashMap;
use std::num::NonZeroU32;
use std::rc::Rc;

#[derive(Clone, Debug, PartialEq)]
enum Object {
    Texture(wgpu::Texture),
    Buffer(wgpu::Buffer),
}

impl Object {
    /// The mip a UAV binding of `mip` views: a mip the texture lacks is its
    /// last, as AMD's Vulkan backend binds it (`executeGpuJobCompute`,
    /// `sdk/src/backends/vk/ffx_vk.cpp:3769-3771`). FSR2's luminance pyramid
    /// binds mips 4 and 5 of a texture that has them only from a 64-pixel
    /// maximum render size (`ffx_fsr2.cpp:669-678, 998-1004`).
    fn uav_mip(&self, mip: u32) -> u32 {
        match self {
            Self::Texture(texture) => mip.min(texture.mip_level_count().saturating_sub(1)),
            Self::Buffer(_) => mip,
        }
    }
}

/// What an `FfxResource::resource` handle refers to.
#[derive(Clone, Debug)]
struct Handle {
    object: Object,
    description: FfxResourceDescription,
    name: String,
}

struct TextureBuffer {
    texture: wgpu::Texture,
    buffer: wgpu::Buffer,
    to_buffer: wgpu::BindGroup,
    to_texture: Option<wgpu::BindGroup>,
}

#[derive(Clone)]
struct TextureBufferPipelines {
    to_buffer: wgpu::ComputePipeline,
    to_texture: wgpu::ComputePipeline,
}

struct Resource {
    handle: Handle,
    state: FfxResourceStates,
    effect_context_id: u32,
    /// Registered by `fpRegisterResource`; released by `fpUnregisterResources`.
    dynamic: bool,
    /// The `FfxResource::resource` that `fpGetResource` returns.
    handle_id: usize,
    /// Row pitch of an upload buffer that initializes a texture.
    upload_row_pitch: Option<u32>,
    bytes: u64,
}

struct Pipeline {
    effect_context_id: u32,
    effect: FfxEffect,
    pass: FfxPass,
    permutation: u32,
    pipeline: wgpu::ComputePipeline,
    output_source: Option<String>,
    spd_epilogue: Option<wgpu::ComputePipeline>,
    layout: wgpu::BindGroupLayout,
    /// Layout entries by WGSL binding.
    entries: HashMap<u32, wgpu::BindGroupLayoutEntry>,
    /// Constant buffer sizes by WGSL binding, from the WGSL declaration.
    constant_sizes: HashMap<u32, u64>,
    /// One uniform buffer per constant buffer binding, which each job's
    /// constants are copied into before it runs.
    constants: Vec<(u32, wgpu::Buffer)>,
    samplers: Vec<(u32, wgpu::Sampler)>,
    /// The groups of the latest jobs with what each binds, most recent
    /// first. FSR2's passes bind one of two resource sets, alternating by
    /// frame (`ffx_fsr2.cpp:1056-1069`), so two are kept.
    groups: RefCell<Vec<(Vec<JobBinding>, wgpu::BindGroup)>>,
}

/// Groups each pipeline keeps (`Pipeline::groups`).
const KEPT_GROUPS: usize = 2;

/// What a compute job binds at one WGSL binding and array index: a texture,
/// whole for an SRV or one mip for a UAV, or a buffer range.
#[derive(Debug, PartialEq)]
struct JobBinding {
    binding: u32,
    array_index: u32,
    object: Object,
    /// The UAV mip of a texture.
    mip: Option<u32>,
    offset: u64,
    size: Option<u64>,
}

/// A job's constant buffer in the upload buffer of `stage_constants`.
struct StagedConstants {
    /// Its WGSL binding.
    binding: u32,
    offset: u64,
    size: u64,
}

struct EffectContext {
    // Only this context may execute or abandon its dispatch when dynamic
    // registrations are retired and their internal indices become reusable.
    jobs: Vec<FfxGpuJobDescription>,
    effect: FfxEffect,
    dynamic: Vec<usize>,
}

/// The wgpu `FfxInterface`. Share it with the SDK components as an
/// [`FfxInterfaceRef`] (see [`ffx_get_interface_wgpu`]).
pub(super) struct FfxWgpuBackend {
    device: wgpu::Device,
    fp16: bool,
    /// By `FfxResourceInternal::internalIndex`; index 0 is the null resource.
    resources: Vec<Option<Resource>>,
    free_dynamic: Vec<usize>,
    handles: HashMap<usize, Handle>,
    next_handle: usize,
    external_handles: Vec<usize>,
    contexts: Vec<Option<EffectContext>>,
    /// By `FfxPipelineState::pipeline - 1`.
    pipelines: Vec<Option<Pipeline>>,
    // Uploads created before dispatch may belong to a shared resource context
    // that never dispatches jobs of its own. Drain them before the next effect.
    initializations: Vec<(u32, FfxGpuJobDescription)>,
    /// By `FfxCommandList - 1`.
    command_lists: Vec<Option<wgpu::CommandEncoder>>,
    clears: HashMap<wgpu::TextureFormat, wgpu::ComputePipeline>,
    texture_buffers: Vec<TextureBuffer>,
    output_variants: HashMap<(usize, wgpu::TextureFormat), usize>,
    texture_buffer_pipelines: HashMap<wgpu::TextureFormat, TextureBufferPipelines>,
    /// Compiled for contexts that are gone.
    spare: Vec<Pipeline>,
    keep_pipelines: bool,
    /// The first job that stopped `execute_gpu_jobs` since
    /// `take_job_error`, whose result the SDK's dispatch ignores.
    job_error: Option<FfxWgpuJobError>,
}

/// A GPU job that stopped `execute_gpu_jobs`, which
/// [`FfxWgpuBackend::take_job_error`] reports.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct FfxWgpuJobError {
    /// `FFX_ERROR_BACKEND_API_ERROR` where wgpu rejected one of the job's
    /// objects (SDK-P28); otherwise the code of the backend's own refusal,
    /// such as `FFX_ERROR_INVALID_ARGUMENT`.
    pub(super) code: FfxErrorCode,
    /// wgpu's message for the object it rejected, or which job the backend
    /// refused.
    pub(super) message: String,
}

impl std::fmt::Display for FfxWgpuJobError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({:#x})", self.message, self.code)
    }
}

impl std::error::Error for FfxWgpuJobError {}

/// Why a job stopped: its code, and wgpu's message where wgpu rejected one
/// of its objects.
struct JobFailure {
    code: FfxErrorCode,
    rejection: Option<String>,
}

impl From<FfxErrorCode> for JobFailure {
    fn from(code: FfxErrorCode) -> Self {
        Self {
            code,
            rejection: None,
        }
    }
}

/// wgpu's validation and out-of-memory scopes around a job's object creation
/// (SDK-P28). wgpu reports an object it rejects when it is created, but the
/// error of recording it only at the encoder's `finish`, where it invalidates
/// the caller's whole encoder, so a job checks its new objects before
/// recording them. The fields drop in order, popping the inner scope first,
/// as wgpu requires.
struct CreationScopes {
    out_of_memory: wgpu::ErrorScopeGuard,
    validation: wgpu::ErrorScopeGuard,
}

impl CreationScopes {
    fn push(device: &wgpu::Device) -> Self {
        let validation = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let out_of_memory = device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
        Self {
            out_of_memory,
            validation,
        }
    }

    /// Fails with `FFX_ERROR_BACKEND_API_ERROR` and wgpu's message if wgpu
    /// rejected an object created inside the scopes. Native wgpu resolves a
    /// pop at once; WebGPU resolves it later, so there this sees nothing and
    /// the error stays deferred to `finish`.
    fn check(self) -> Result<(), JobFailure> {
        let Self {
            out_of_memory,
            validation,
        } = self;
        let out_of_memory = resolved(out_of_memory.pop());
        let validation = resolved(validation.pop());
        match validation.or(out_of_memory) {
            Some(error) => Err(JobFailure {
                code: FFX_ERROR_BACKEND_API_ERROR,
                rejection: Some(error.to_string()),
            }),
            None => Ok(()),
        }
    }
}

/// wgpu's `create_buffer_init`, which panics if the device was lost.
fn buffer_init(
    device: &wgpu::Device,
    descriptor: &wgpu::util::BufferInitDescriptor,
) -> wgpu::Buffer {
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: descriptor.label,
        size: (descriptor.contents.len() as u64)
            .next_multiple_of(wgpu::COPY_BUFFER_ALIGNMENT)
            .max(wgpu::COPY_BUFFER_ALIGNMENT),
        usage: descriptor.usage,
        mapped_at_creation: true,
    });
    if let Ok(mut mapped) = buffer.get_mapped_range_mut(..) {
        mapped
            .slice(..descriptor.contents.len())
            .copy_from_slice(descriptor.contents);
        drop(mapped);
        buffer.unmap();
    }
    buffer
}

/// A popped scope's error, if its future is ready.
pub(super) fn resolved(future: impl Future<Output = Option<wgpu::Error>>) -> Option<wgpu::Error> {
    let mut future = std::pin::pin!(future);
    match future
        .as_mut()
        .poll(&mut std::task::Context::from_waker(std::task::Waker::noop()))
    {
        std::task::Poll::Ready(error) => error,
        std::task::Poll::Pending => None,
    }
}

/// `ffxGetInterfaceDX12` for wgpu: a backend for `device`, and the same
/// backend as the components' `backendInterface`. Keep the concrete reference
/// for the command-list and resource functions.
pub(super) fn ffx_get_interface_wgpu(
    device: &wgpu::Device,
) -> (Rc<RefCell<FfxWgpuBackend>>, FfxInterfaceRef) {
    let backend = Rc::new(RefCell::new(FfxWgpuBackend::new(device)));
    let interface: FfxInterfaceRef = backend.clone();
    (backend, interface)
}

impl FfxWgpuBackend {
    /// A backend for `device` using portable reflections storage formats.
    pub(super) fn new(device: &wgpu::Device) -> Self {
        Self {
            device: device.clone(),
            fp16: device.features().contains(wgpu::Features::SHADER_F16),
            resources: vec![None],
            free_dynamic: Vec::new(),
            handles: HashMap::new(),
            next_handle: 1,
            external_handles: Vec::new(),
            contexts: Vec::new(),
            pipelines: Vec::new(),
            initializations: Vec::new(),
            command_lists: Vec::new(),
            clears: HashMap::new(),
            texture_buffers: Vec::new(),
            output_variants: HashMap::new(),
            texture_buffer_pipelines: HashMap::new(),
            spare: Vec::new(),
            keep_pipelines: false,
            job_error: None,
        }
    }

    /// `ffxGetCommandListDX12`: moves `encoder` into the backend and returns
    /// the `FfxCommandList` that dispatch descriptions carry.
    pub(super) fn ffx_get_command_list_wgpu(
        &mut self,
        encoder: wgpu::CommandEncoder,
    ) -> FfxCommandList {
        if let Some(index) = self.command_lists.iter().position(Option::is_none) {
            self.command_lists[index] = Some(encoder);
            index + 1
        } else {
            self.command_lists.push(Some(encoder));
            self.command_lists.len()
        }
    }

    /// Returns the encoder of `command_list`, with every executed job recorded,
    /// and releases the handles of [`Self::ffx_get_resource_wgpu`].
    pub(super) fn ffx_take_command_list_wgpu(
        &mut self,
        command_list: FfxCommandList,
    ) -> Option<wgpu::CommandEncoder> {
        let encoder = self
            .command_lists
            .get_mut(command_list.checked_sub(1)?)?
            .take()?;
        for handle in self.external_handles.drain(..) {
            self.handles.remove(&handle);
        }
        self.prune_texture_buffers();
        Some(encoder)
    }

    fn prune_texture_buffers(&mut self) {
        self.texture_buffers.retain(|backing| {
            self.handles
                .values()
                .any(|handle| handle.object == Object::Texture(backing.texture.clone()))
        });
    }

    /// `ffxGetResourceDX12`: an `FfxResource` for a caller texture, described
    /// by [`ffx_get_resource_description_wgpu`]. Valid until the next
    /// [`Self::ffx_take_command_list_wgpu`]. Each pass views the texture as its
    /// binding declares, e.g. as a cube for the environment map. Captures and
    /// copy sources need `COPY_SRC`; the output needs `COPY_DST`.
    pub(super) fn ffx_get_resource_wgpu(
        &mut self,
        texture: &wgpu::Texture,
        name: &str,
        state: FfxResourceStates,
    ) -> FfxResource {
        let description = ffx_get_resource_description_wgpu(texture);
        self.external_resource(Object::Texture(texture.clone()), description, name, state)
    }

    fn external_resource(
        &mut self,
        object: Object,
        description: FfxResourceDescription,
        name: &str,
        state: FfxResourceStates,
    ) -> FfxResource {
        let handle = self.insert_handle(Handle {
            object,
            description,
            name: name.to_owned(),
        });
        self.external_handles.push(handle);
        FfxResource {
            resource: handle,
            description,
            state,
            name: name.to_owned(),
        }
    }

    /// The first job that stopped `execute_gpu_jobs` since the last call, if
    /// any. A failed job records nothing invalid and the jobs after it are not
    /// executed (SDK-P28): a job whose new views or bind group wgpu rejects
    /// fails with `FFX_ERROR_BACKEND_API_ERROR` and wgpu's message before
    /// recording them. The SDK's dispatch (for example
    /// `ffxFsr2ContextDispatch`) ignores `fpExecuteGpuJobs`'s result, so check
    /// this after taking the command list back: the effect's output is
    /// undefined for the frame.
    pub(super) fn take_job_error(&mut self) -> Option<FfxWgpuJobError> {
        self.job_error.take()
    }

    fn insert_handle(&mut self, handle: Handle) -> usize {
        let id = self.next_handle;
        self.next_handle += 1;
        self.handles.insert(id, handle);
        id
    }

    fn resource(&self, resource: FfxResourceInternal) -> Result<&Resource, FfxErrorCode> {
        usize::try_from(resource.internal_index)
            .ok()
            .and_then(|index| self.resources.get(index))
            .and_then(Option::as_ref)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)
    }

    fn insert_static(&mut self, resource: Resource) -> FfxResourceInternal {
        self.resources.push(Some(resource));
        FfxResourceInternal {
            internal_index: i32::try_from(self.resources.len() - 1).unwrap(),
        }
    }

    fn texture(&self, resource: FfxResourceInternal) -> Result<&wgpu::Texture, FfxErrorCode> {
        match &self.resource(resource)?.handle.object {
            Object::Texture(texture) => Ok(texture),
            Object::Buffer(_) => Err(FFX_ERROR_INVALID_ARGUMENT),
        }
    }

    fn pipeline(&self, state: &FfxPipelineState) -> Result<&Pipeline, FfxErrorCode> {
        state
            .pipeline
            .checked_sub(1)
            .and_then(|index| self.pipelines.get(index))
            .and_then(Option::as_ref)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)
    }

    fn clear_pipeline(
        &mut self,
        format: wgpu::TextureFormat,
    ) -> Result<wgpu::ComputePipeline, FfxErrorCode> {
        if let Some(pipeline) = self.clears.get(&format) {
            return Ok(pipeline.clone());
        }
        let storage = storage_format_name(format).ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        let value = match format {
            wgpu::TextureFormat::R32Uint | wgpu::TextureFormat::R8Uint => {
                "bitcast<vec4<u32>>(color)"
            }
            wgpu::TextureFormat::Rg16Sint => "bitcast<vec4<i32>>(color)",
            _ => "color",
        };
        let module = self
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("FFX_GPU_JOB_CLEAR_FLOAT"),
                source: wgpu::ShaderSource::Wgsl(
                    format!(
                        "@group(0) @binding(0) var cleared: texture_storage_2d<{storage}, write>;
@group(0) @binding(1) var<uniform> color: vec4<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {{
    let size = textureDimensions(cleared);
    if (id.x < size.x && id.y < size.y) {{ textureStore(cleared, id.xy, {value}); }}
}}"
                    )
                    .into(),
                ),
            });
        let pipeline = self
            .device
            .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("FFX_GPU_JOB_CLEAR_FLOAT"),
                layout: None,
                module: &module,
                entry_point: Some("main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                cache: None,
            });
        self.clears.insert(format, pipeline.clone());
        Ok(pipeline)
    }

    /// `ClearUnorderedAccessViewFloat` on the target's UAV (mip 0), as a
    /// storage write of `color`.
    fn execute_clear(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        clear: &FfxClearFloatJobDescription,
    ) -> Result<(), JobFailure> {
        if let Object::Buffer(buffer) = &self.resource(clear.target)?.handle.object {
            // A texture backed by a buffer (`back_buffer_bindings`): zero is
            // zero in every format; other colours would need the format's
            // conversion, which no SDK recipe clears such a texture with.
            if clear.color != [0.0; 4] {
                return Err(FFX_ERROR_INVALID_ARGUMENT.into());
            }
            encoder.clear_buffer(buffer, 0, None);
            return Ok(());
        }
        let texture = self.texture(clear.target)?.clone();
        // Only zero is used for narrow integer formats by the SDK; their
        // nonzero ClearFloat conversion is not part of this backend contract.
        if matches!(
            texture.format(),
            wgpu::TextureFormat::R8Uint | wgpu::TextureFormat::Rg16Sint
        ) && clear.color != [0.0; 4]
        {
            return Err(FFX_ERROR_INVALID_ARGUMENT.into());
        }
        let pipeline = self.clear_pipeline(texture.format())?;
        let scopes = CreationScopes::push(&self.device);
        let view = texture.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::D2),
            mip_level_count: Some(1),
            array_layer_count: Some(1),
            ..Default::default()
        });
        let color = buffer_init(
            &self.device,
            &wgpu::util::BufferInitDescriptor {
                label: Some("FfxClearFloatJobDescription::color"),
                contents: bytemuck::cast_slice(&clear.color),
                usage: wgpu::BufferUsages::UNIFORM,
            },
        );
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("FFX_GPU_JOB_CLEAR_FLOAT"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: color.as_entire_binding(),
                },
            ],
        });
        scopes.check()?;
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("FFX_GPU_JOB_CLEAR_FLOAT"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(texture.width().div_ceil(8), texture.height().div_ceil(8), 1);
        Ok(())
    }

    fn execute_copy(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        copy: &FfxCopyJobDescription,
    ) -> Result<(), FfxErrorCode> {
        let src = self.resource(copy.src)?;
        let dst = self.resource(copy.dst)?;
        match (&src.handle.object, &dst.handle.object) {
            (Object::Buffer(from), Object::Buffer(to)) => {
                let size = if copy.size == 0 {
                    from.size() - u64::from(copy.src_offset)
                } else {
                    u64::from(copy.size)
                };
                encoder.copy_buffer_to_buffer(
                    from,
                    u64::from(copy.src_offset),
                    to,
                    u64::from(copy.dst_offset),
                    size,
                );
            }
            (Object::Buffer(from), Object::Texture(to)) => {
                let row_pitch = src.upload_row_pitch.ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
                encoder.copy_buffer_to_texture(
                    wgpu::TexelCopyBufferInfo {
                        buffer: from,
                        layout: wgpu::TexelCopyBufferLayout {
                            offset: u64::from(copy.src_offset),
                            bytes_per_row: Some(row_pitch),
                            rows_per_image: Some(to.height()),
                        },
                    },
                    to.as_image_copy(),
                    to.size(),
                );
            }
            (Object::Texture(from), Object::Texture(to)) => {
                // The whole source subresource, which may be smaller than the
                // destination (SDK-P8).
                encoder.copy_texture_to_texture(
                    from.as_image_copy(),
                    to.as_image_copy(),
                    wgpu::Extent3d {
                        width: from.width(),
                        height: from.height(),
                        depth_or_array_layers: from.depth_or_array_layers(),
                    },
                );
            }
            (Object::Texture(_), Object::Buffer(_)) => return Err(FFX_ERROR_INVALID_ARGUMENT),
        }
        Ok(())
    }

    /// What `job` binds, in its pipeline's binding order.
    fn job_bindings(
        &self,
        pipeline: &Pipeline,
        job: &FfxComputeJobDescription,
    ) -> Result<Vec<JobBinding>, FfxErrorCode> {
        let state = &job.pipeline;
        let mut bindings = Vec::new();
        let mut bind = |binding: u32, array_index, object, mip, offset, size| {
            bindings.push(JobBinding {
                binding,
                array_index,
                object,
                mip,
                offset,
                size,
            });
        };
        for (binding, srv) in state.srv_texture_bindings.iter().zip(&job.srv_textures) {
            let wgsl = FFX_WGSL_BINDING_OFFSET_SRV + binding.slot_index;
            let object = self.texture_binding_object(pipeline, wgsl, srv.resource)?;
            bind(wgsl, binding.array_index, object, None, 0, None);
        }
        for (binding, uav) in state.uav_texture_bindings.iter().zip(&job.uav_textures) {
            let wgsl = FFX_WGSL_BINDING_OFFSET_UAV + binding.slot_index;
            let entry = pipeline
                .entries
                .get(&wgsl)
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
            let object = self.texture_binding_object(pipeline, wgsl, uav.resource)?;
            // Buffer bindings were prepared by `back_buffer_bindings`.
            let as_buffer = matches!(entry.ty, wgpu::BindingType::Buffer { .. });
            let mip = match (&object, as_buffer) {
                (Object::Buffer(_), true) => None,
                (Object::Texture(_), false) => {
                    use sp_fidelity::frameinterpolation::FfxFrameInterpolationPass as Pass;
                    // FI declares all twelve SPD mip UAVs. Preserve the requested
                    // mip here so absent, unused mips get distinct inert views.
                    let fi_spd = pipeline.effect == FfxEffect::FrameInterpolation
                        && (pipeline.pass == Pass::InpaintingPyramid as u32
                            || pipeline.pass == Pass::GameVectorFieldInpaintingPyramid as u32);
                    Some(if fi_spd {
                        uav.mip
                    } else {
                        object.uav_mip(uav.mip)
                    })
                }
                _ => return Err(FFX_ERROR_INVALID_ARGUMENT),
            };
            bind(wgsl, binding.array_index, object, mip, 0, None);
        }
        let srv_buffers = state.srv_buffer_bindings.iter().zip(
            job.srv_buffers
                .iter()
                .map(|b| (b.resource, b.offset, b.size)),
        );
        let uav_buffers = state.uav_buffer_bindings.iter().zip(
            job.uav_buffers
                .iter()
                .map(|b| (b.resource, b.offset, b.size)),
        );
        for (offset, (binding, (resource, start, size))) in srv_buffers
            .map(|b| (FFX_WGSL_BINDING_OFFSET_SRV, b))
            .chain(uav_buffers.map(|b| (FFX_WGSL_BINDING_OFFSET_UAV, b)))
        {
            let object = self.resource(resource)?.handle.object.clone();
            if !matches!(object, Object::Buffer(_)) {
                return Err(FFX_ERROR_INVALID_ARGUMENT);
            }
            bind(
                offset + binding.slot_index,
                binding.array_index,
                object,
                None,
                u64::from(start),
                (size != 0).then_some(u64::from(size)),
            );
        }
        Ok(bindings)
    }

    /// A group of `pipeline` binding `bindings`, its constant buffers and its
    /// samplers.
    fn bind_group(
        &self,
        pipeline: &Pipeline,
        label: &str,
        bindings: &[JobBinding],
    ) -> Result<wgpu::BindGroup, FfxErrorCode> {
        let entry = |binding: u32| {
            pipeline
                .entries
                .get(&binding)
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)
        };
        // Texture views by WGSL binding and array index, and buffers by WGSL
        // binding: SRV/UAV buffer ranges, textures backed by buffers and the
        // constants.
        let mut views: Vec<(u32, Vec<Option<wgpu::TextureView>>)> = Vec::new();
        let mut buffers: Vec<(u32, &wgpu::Buffer, u64, Option<u64>)> = Vec::new();
        for b in bindings {
            let texture = match &b.object {
                Object::Buffer(buffer) => {
                    buffers.push((b.binding, buffer, b.offset, b.size));
                    continue;
                }
                Object::Texture(texture) => texture,
            };
            let view = if b.mip.is_some_and(|mip| mip >= texture.mip_level_count()) {
                // SPD guards every absent mip by its dispatched mip count
                // (ffx_spd.h:496-511,538). Aliasing these unused views to the
                // last real mip mixes read/write usages forbidden by wgpu.
                self.device
                    .create_texture(&wgpu::TextureDescriptor {
                        label: Some("FidelityFX unused SPD mip"),
                        size: wgpu::Extent3d {
                            width: 1,
                            height: 1,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: texture.format(),
                        usage: wgpu::TextureUsages::STORAGE_BINDING,
                        view_formats: &[],
                    })
                    .create_view(&wgpu::TextureViewDescriptor::default())
            } else if let Some(mip) = b.mip {
                texture.create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(wgpu::TextureViewDimension::D2),
                    base_mip_level: mip,
                    mip_level_count: Some(1),
                    array_layer_count: Some(1),
                    ..Default::default()
                })
            } else {
                let wgpu::BindingType::Texture { view_dimension, .. } = entry(b.binding)?.ty else {
                    return Err(FFX_ERROR_INVALID_ARGUMENT);
                };
                texture.create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(view_dimension),
                    aspect: if texture.format().is_depth_stencil_format() {
                        wgpu::TextureAspect::DepthOnly
                    } else {
                        wgpu::TextureAspect::All
                    },
                    ..Default::default()
                })
            };
            let count = entry(b.binding)?.count.map_or(1, NonZeroU32::get) as usize;
            let index = if let Some(index) = views.iter().position(|(w, _)| *w == b.binding) {
                index
            } else {
                views.push((b.binding, vec![None; count]));
                views.len() - 1
            };
            *views[index]
                .1
                .get_mut(b.array_index as usize)
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)? = Some(view);
        }
        let views = views
            .into_iter()
            .map(|(binding, views)| {
                let views: Option<Vec<_>> = views.into_iter().collect();
                views
                    .map(|views| (binding, views))
                    .ok_or(FFX_ERROR_INVALID_ARGUMENT)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let view_refs: Vec<(u32, Vec<&wgpu::TextureView>)> = views
            .iter()
            .map(|(binding, views)| (*binding, views.iter().collect()))
            .collect();
        for (binding, buffer) in &pipeline.constants {
            buffers.push((*binding, buffer, 0, None));
        }

        let mut entries: Vec<wgpu::BindGroupEntry> = Vec::new();
        for (binding, views) in &view_refs {
            entries.push(wgpu::BindGroupEntry {
                binding: *binding,
                resource: if entry(*binding)?.count.is_some() {
                    wgpu::BindingResource::TextureViewArray(views)
                } else {
                    wgpu::BindingResource::TextureView(views[0])
                },
            });
        }
        for (binding, buffer, offset, size) in buffers {
            entries.push(wgpu::BindGroupEntry {
                binding,
                resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                    buffer,
                    offset,
                    size: size.and_then(std::num::NonZeroU64::new),
                }),
            });
        }
        for (binding, sampler) in &pipeline.samplers {
            entries.push(wgpu::BindGroupEntry {
                binding: *binding,
                resource: wgpu::BindingResource::Sampler(sampler),
            });
        }
        Ok(self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some(label),
            layout: &pipeline.layout,
            entries: &entries,
        }))
    }

    /// Every compute job's constant buffers in one upload buffer, as the
    /// SDK's DX12 backend copies them into its upload ring
    /// (`FallbackConstantAllocator` in `ffx_dx12.cpp`): each zero-padded or
    /// cut to its WGSL struct, which the shader reads no further than. Per
    /// job, each constant buffer's WGSL binding, offset and size; a job whose
    /// pipeline is invalid stages nothing and fails when it executes.
    fn stage_constants(
        &self,
        jobs: &[FfxGpuJobDescription],
    ) -> (Option<wgpu::Buffer>, Vec<Vec<StagedConstants>>) {
        let mut words: Vec<u32> = Vec::new();
        let mut ranges = Vec::with_capacity(jobs.len());
        for job in jobs {
            let mut job_ranges = Vec::new();
            if let FfxGpuJobDescriptor::Compute(compute) = &job.descriptor
                && let Ok(pipeline) = self.pipeline(&compute.pipeline)
            {
                let cbs = compute.pipeline.constant_buffer_bindings.iter();
                for (binding, cb) in cbs.zip(&compute.cbs) {
                    let wgsl = FFX_WGSL_BINDING_OFFSET_CBV + binding.slot_index;
                    let Some(size) = pipeline.constant_sizes.get(&wgsl) else {
                        continue;
                    };
                    let start = words.len();
                    words.extend_from_slice(&cb.data[..cb.num_32bit_entries as usize]);
                    words.resize(start + size.div_ceil(4) as usize, 0);
                    job_ranges.push(StagedConstants {
                        binding: wgsl,
                        offset: start as u64 * 4,
                        size: (words.len() - start) as u64 * 4,
                    });
                }
            }
            ranges.push(job_ranges);
        }
        let upload = (!words.is_empty()).then(|| {
            buffer_init(
                &self.device,
                &wgpu::util::BufferInitDescriptor {
                    label: Some("FfxConstantBuffer upload"),
                    contents: bytemuck::cast_slice(&words),
                    usage: wgpu::BufferUsages::COPY_SRC,
                },
            )
        });
        (upload, ranges)
    }

    /// Records `job` with the constants `stage_constants` staged for it in
    /// `upload`. Its pipeline keeps the group it binds while later jobs bind
    /// the same resources (`Pipeline::groups`).
    fn execute_compute(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        job: &FfxComputeJobDescription,
        upload: Option<&wgpu::Buffer>,
        constants: &[StagedConstants],
    ) -> Result<(), JobFailure> {
        let output = self.output_format(job)?;
        let pipeline = if let Some(format) = output
            && let Some(index) = self.output_variants.get(&(job.pipeline.pipeline, format))
        {
            self.pipelines[*index]
                .as_ref()
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)?
        } else {
            self.pipeline(&job.pipeline)?
        };
        let state = &job.pipeline;
        let bindings = self.job_bindings(pipeline, job)?;
        let group = {
            let mut groups = pipeline.groups.borrow_mut();
            if let Some(index) = groups.iter().position(|(bound, _)| *bound == bindings) {
                let kept = groups.remove(index);
                groups.insert(0, kept);
            } else {
                let scopes = CreationScopes::push(&self.device);
                let group = self.bind_group(pipeline, &state.name, &bindings)?;
                scopes.check()?;
                groups.insert(0, (bindings, group));
                groups.truncate(KEPT_GROUPS);
            }
            groups[0].1.clone()
        };
        for binding in &state.constant_buffer_bindings {
            let wgsl = FFX_WGSL_BINDING_OFFSET_CBV + binding.slot_index;
            let staged = constants
                .iter()
                .find(|staged| staged.binding == wgsl)
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
            let (_, buffer) = pipeline
                .constants
                .iter()
                .find(|(constant, _)| *constant == wgsl)
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
            let upload = upload.ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
            encoder.copy_buffer_to_buffer(upload, staged.offset, buffer, 0, staged.size);
        }

        let epilogue = pipeline.spd_epilogue.as_ref().filter(|_| {
            state
                .constant_buffer_bindings
                .iter()
                .zip(&job.cbs)
                .any(|(binding, cb)| binding.name == "cbInpaintingPyramid" && cb.data[0] > 6)
        });
        let [x, y, z] = job.dimensions;
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some(&state.name),
            timestamp_writes: None,
        });
        pass.set_pipeline(&pipeline.pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(x, y, z);
        drop(pass);
        if let Some(epilogue) = epilogue {
            // WGSL has no device-wide acquire/release equivalent for AMD's
            // globallycoherent mip-5 handoff. Separate passes publish all
            // tile writes before the unchanged SPD tail reads them.
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("FidelityFX SPD epilogue"),
                timestamp_writes: None,
            });
            pass.set_pipeline(epilogue);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(1, 1, z);
        }
        Ok(())
    }

    fn output_format(
        &self,
        job: &FfxComputeJobDescription,
    ) -> Result<Option<wgpu::TextureFormat>, FfxErrorCode> {
        if self.pipeline(&job.pipeline)?.output_source.is_none() {
            return Ok(None);
        }
        let resource = job
            .pipeline
            .uav_texture_bindings
            .iter()
            .zip(&job.uav_textures)
            .find(|(binding, _)| binding.name == "rw_output")
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?
            .1
            .resource;
        Ok(Some(self.texture(resource)?.format()))
    }

    fn prepare_output_pipeline(
        &mut self,
        job: &FfxComputeJobDescription,
    ) -> Result<(), JobFailure> {
        match self.output_format(job)? {
            Some(format) => self.output_variant(&job.pipeline, format),
            None => Ok(()),
        }
    }

    /// What was compiled so far.
    #[cfg(test)]
    pub(super) fn compiled(&self) -> [Vec<String>; 3] {
        let formats = |formats: Vec<&wgpu::TextureFormat>| {
            let mut formats: Vec<_> = formats.iter().map(|f| format!("{f:?}")).collect();
            formats.sort();
            formats
        };
        [
            vec![(self.pipelines.iter().flatten().count() + self.spare.len()).to_string()],
            formats(self.clears.keys().collect()),
            formats(self.texture_buffer_pipelines.keys().collect()),
        ]
    }

    /// Keeps the pipelines of contexts that are destroyed from here on, for contexts created later;
    /// or no longer keeps any more.
    pub(super) fn keep_pipelines(&mut self, keep: bool) {
        self.keep_pipelines = keep;
    }

    /// Compiles what is otherwise compiled when it is first dispatched: the pipelines that write
    /// outputs of a format, and those that clear and copy textures of others.
    pub(super) fn warm_up(
        &mut self,
        output: wgpu::TextureFormat,
        cleared: &[wgpu::TextureFormat],
        buffers: &[wgpu::TextureFormat],
    ) -> Result<(), FfxErrorCode> {
        for index in 0..self.pipelines.len() {
            let state = FfxPipelineState {
                pipeline: index + 1,
                ..Default::default()
            };
            if self
                .pipeline(&state)
                .is_ok_and(|pipeline| pipeline.output_source.is_some())
            {
                self.output_variant(&state, output)
                    .map_err(|_| FFX_ERROR_INVALID_ARGUMENT)?;
            }
        }
        for format in cleared {
            self.clear_pipeline(*format)?;
        }
        for format in buffers {
            self.texture_buffer_pipelines(*format);
        }
        Ok(())
    }

    fn compile(
        &mut self,
        blob: &FfxShaderBlob,
        effect: FfxEffect,
        pass: FfxPass,
        permutation_options: u32,
        pipeline_description: &FfxPipelineDescription<'_>,
        effect_context_id: u32,
    ) -> Result<Pipeline, FfxErrorCode> {
        let source = ffx_get_wgsl_source(blob).ok_or(FFX_ERROR_BACKEND_API_ERROR)?;
        let source = if effect == FfxEffect::Fsr3Upscaler {
            source.replace(
                "texture_storage_2d<rg16float, read_write>",
                "texture_storage_2d<rgba16float, read_write>",
            )
        } else {
            source
        };
        let source = naga_workarounds(source, self.device.adapter_info().backend);
        let reflection = Reflection::new(&source)?;

        let tables: [(&[FfxShaderBlobBinding], u32); 6] = [
            (blob.bound_constant_buffers, FFX_WGSL_BINDING_OFFSET_CBV),
            (blob.bound_srv_textures, FFX_WGSL_BINDING_OFFSET_SRV),
            (blob.bound_uav_textures, FFX_WGSL_BINDING_OFFSET_UAV),
            (blob.bound_srv_buffers, FFX_WGSL_BINDING_OFFSET_SRV),
            (blob.bound_uav_buffers, FFX_WGSL_BINDING_OFFSET_UAV),
            (blob.bound_samplers, FFX_WGSL_BINDING_OFFSET_SAMPLER),
        ];
        let mut entries = HashMap::new();
        let mut constant_sizes = HashMap::new();
        for (table, offset) in tables {
            for b in table {
                let binding = offset + b.binding;
                let (ty, count, size) = reflection.binding(binding)?;
                if count.map_or(1, NonZeroU32::get) != b.count {
                    return Err(FFX_ERROR_BACKEND_API_ERROR);
                }
                if let Some(size) = size {
                    constant_sizes.insert(binding, size);
                }
                entries.insert(
                    binding,
                    wgpu::BindGroupLayoutEntry {
                        binding,
                        visibility: wgpu::ShaderStages::COMPUTE,
                        ty,
                        count,
                    },
                );
            }
        }
        let label = Some(pipeline_description.name.as_str());
        let mut layout_entries: Vec<_> = entries.values().copied().collect();
        layout_entries.sort_by_key(|e| e.binding);
        let layout = self
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label,
                entries: &layout_entries,
            });
        let pipeline_layout = self
            .device
            .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label,
                bind_group_layouts: &[Some(&layout)],
                immediate_size: 0,
            });
        let output_source = (effect == FfxEffect::FrameInterpolation
            && source.contains("var rw_output:"))
        .then(|| source.clone());
        let module = self
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label,
                source: wgpu::ShaderSource::Wgsl(source.into()),
            });
        let split_spd = effect == FfxEffect::FrameInterpolation
            && (pass == FfxFrameInterpolationPass::InpaintingPyramid as u32
                || pass == FfxFrameInterpolationPass::GameVectorFieldInpaintingPyramid as u32);
        let pipeline = self
            .device
            .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label,
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(FFX_WGSL_ENTRY_POINT),
                compilation_options: wgpu::PipelineCompilationOptions {
                    constants: if split_spd { &[("spdPhase", 1.0)] } else { &[] },
                    ..Default::default()
                },
                cache: None,
            });
        let spd_epilogue = split_spd.then(|| {
            self.device
                .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some("FidelityFX SPD epilogue"),
                    layout: Some(&pipeline_layout),
                    module: &module,
                    entry_point: Some(FFX_WGSL_ENTRY_POINT),
                    compilation_options: wgpu::PipelineCompilationOptions {
                        constants: &[("spdPhase", 2.0)],
                        ..Default::default()
                    },
                    cache: None,
                })
        });
        // Static samplers: register sN is the description's Nth sampler.
        let samplers = blob
            .bound_samplers
            .iter()
            .map(|b| {
                let description = pipeline_description
                    .samplers
                    .get(b.binding as usize)
                    .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
                Ok((
                    FFX_WGSL_BINDING_OFFSET_SAMPLER + b.binding,
                    self.device.create_sampler(&sampler(description)?),
                ))
            })
            .collect::<Result<Vec<_>, FfxErrorCode>>()?;
        let constants = blob
            .bound_constant_buffers
            .iter()
            .map(|b| {
                let binding = FFX_WGSL_BINDING_OFFSET_CBV + b.binding;
                let size = constant_sizes
                    .get(&binding)
                    .ok_or(FFX_ERROR_BACKEND_API_ERROR)?;
                let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some(b.name),
                    size: size.div_ceil(4) * 4,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                Ok((binding, buffer))
            })
            .collect::<Result<Vec<_>, FfxErrorCode>>()?;
        Ok(Pipeline {
            effect_context_id,
            effect,
            pass,
            permutation: permutation_options,
            pipeline,
            output_source,
            spd_epilogue,
            layout,
            entries,
            constant_sizes,
            constants,
            samplers,
            groups: RefCell::new(Vec::new()),
        })
    }

    fn output_variant(
        &mut self,
        state: &FfxPipelineState,
        format: wgpu::TextureFormat,
    ) -> Result<(), JobFailure> {
        if format == wgpu::TextureFormat::Rgba16Float
            || self.output_variants.contains_key(&(state.pipeline, format))
        {
            return Ok(());
        }
        let original = self.pipeline(state)?;
        let name = format!("{} (output)", original.pass);
        let storage = storage_format_name(format).ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        let source = original.output_source.as_ref().unwrap().replace(
            "var rw_output: texture_storage_2d<rgba16float,",
            &format!("var rw_output: texture_storage_2d<{storage},"),
        );
        let reflection = Reflection::new(&source)?;
        let entries = original
            .entries
            .iter()
            .map(|(binding, entry)| {
                let mut entry = *entry;
                entry.ty = reflection.binding(*binding)?.0;
                Ok((*binding, entry))
            })
            .collect::<Result<HashMap<_, _>, FfxErrorCode>>()?;
        let mut layout_entries: Vec<_> = entries.values().copied().collect();
        layout_entries.sort_by_key(|entry| entry.binding);
        let scopes = CreationScopes::push(&self.device);
        let layout = self
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some(&name),
                entries: &layout_entries,
            });
        let pipeline_layout = self
            .device
            .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some(&name),
                bind_group_layouts: &[Some(&layout)],
                immediate_size: 0,
            });
        let module = self
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(&name),
                source: wgpu::ShaderSource::Wgsl(source.into()),
            });
        let pipeline = self
            .device
            .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(&name),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(FFX_WGSL_ENTRY_POINT),
                compilation_options: Default::default(),
                cache: None,
            });
        scopes.check()?;
        let variant = Pipeline {
            effect_context_id: original.effect_context_id,
            effect: original.effect,
            pass: original.pass,
            permutation: original.permutation,
            pipeline,
            layout,
            entries,
            output_source: None,
            spd_epilogue: None,
            constant_sizes: original.constant_sizes.clone(),
            constants: original.constants.clone(),
            samplers: original.samplers.clone(),
            groups: RefCell::new(Vec::new()),
        };
        let index = self.pipelines.len();
        self.pipelines.push(Some(variant));
        self.output_variants.insert((state.pipeline, format), index);
        Ok(())
    }

    fn texture_binding_object(
        &self,
        pipeline: &Pipeline,
        binding: u32,
        resource: FfxResourceInternal,
    ) -> Result<Object, FfxErrorCode> {
        let object = &self.resource(resource)?.handle.object;
        if pipeline
            .entries
            .get(&binding)
            .is_some_and(|entry| matches!(entry.ty, wgpu::BindingType::Buffer { .. }))
            && let Object::Texture(texture) = object
        {
            return self
                .texture_buffers
                .iter()
                .find(|backing| &backing.texture == texture)
                .map(|backing| Object::Buffer(backing.buffer.clone()))
                .ok_or(FFX_ERROR_INVALID_ARGUMENT);
        }
        Ok(object.clone())
    }

    fn buffer_texture_resources(
        &self,
        job: &FfxComputeJobDescription,
        writable_only: bool,
    ) -> Result<Vec<FfxResourceInternal>, FfxErrorCode> {
        let pipeline = self.pipeline(&job.pipeline)?;
        let mut resources = Vec::new();
        for (offset, bindings) in [
            (
                FFX_WGSL_BINDING_OFFSET_SRV,
                job.pipeline
                    .srv_texture_bindings
                    .iter()
                    .zip(&job.srv_textures)
                    .map(|(binding, resource)| (binding, resource.resource))
                    .collect::<Vec<_>>(),
            ),
            (
                FFX_WGSL_BINDING_OFFSET_UAV,
                job.pipeline
                    .uav_texture_bindings
                    .iter()
                    .zip(&job.uav_textures)
                    .map(|(binding, resource)| (binding, resource.resource))
                    .collect(),
            ),
        ] {
            if writable_only && offset == FFX_WGSL_BINDING_OFFSET_SRV {
                continue;
            }
            for (binding, resource) in bindings {
                if pipeline
                    .entries
                    .get(&(offset + binding.slot_index))
                    .is_some_and(|entry| matches!(entry.ty, wgpu::BindingType::Buffer { .. }))
                    && !resources.contains(&resource)
                {
                    resources.push(resource);
                }
            }
        }
        Ok(resources)
    }

    /// `format` is one that `create_texture_buffer` takes.
    fn texture_buffer_pipelines(&mut self, format: wgpu::TextureFormat) -> TextureBufferPipelines {
        self.texture_buffer_pipelines.entry(format).or_insert_with(|| {
            let make = |to_buffer| {
                let (image, assignment) = match (format, to_buffer) {
                    (wgpu::TextureFormat::R32Uint, true) => (
                        "texture_2d<u32>",
                        "texels[id.y * size.x + id.x] = textureLoad(image, id.xy, 0).x;",
                    ),
                    (wgpu::TextureFormat::R32Uint, false) => (
                        "texture_storage_2d<r32uint, write>",
                        "textureStore(image, id.xy, vec4<u32>(texels[id.y * size.x + id.x]));",
                    ),
                    (wgpu::TextureFormat::Rg16Sint, true) => (
                        "texture_2d<i32>",
                        "let value = bitcast<vec2<u32>>(textureLoad(image, id.xy, 0).xy); texels[id.y * size.x + id.x] = (value.x & 0xffffu) | (value.y << 16u);",
                    ),
                    (wgpu::TextureFormat::Rg16Sint, false) => (
                        "texture_storage_2d<rg16sint, write>",
                        "let value = texels[id.y * size.x + id.x]; textureStore(image, id.xy, vec4<i32>(bitcast<i32>(value << 16u) >> 16, bitcast<i32>(value) >> 16, 0, 0));",
                    ),
                    _ => unreachable!(),
                };
                let access = if to_buffer { "read_write" } else { "read" };
                let declarations = format!("@group(0) @binding(0) var image: {image};
@group(0) @binding(1) var<storage, {access}> texels: array<u32>;");
                let module = self.device.create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("FidelityFX packed integer texture transfer"),
                    source: wgpu::ShaderSource::Wgsl(format!("{declarations}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {{
    let size = textureDimensions(image);
    if (id.x < size.x && id.y < size.y) {{ {assignment} }}
}}" ).into()),
                });
                self.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some("FidelityFX packed integer texture transfer"),
                    layout: None,
                    module: &module,
                    entry_point: Some("main"),
                    compilation_options: Default::default(),
                    cache: None,
                })
            };
            TextureBufferPipelines { to_buffer: make(true), to_texture: make(false) }
        }).clone()
    }

    fn create_texture_buffer(&mut self, texture: &wgpu::Texture) -> Result<(), JobFailure> {
        if !matches!(
            texture.format(),
            wgpu::TextureFormat::R32Uint | wgpu::TextureFormat::Rg16Sint
        ) || texture.mip_level_count() != 1
            || texture.depth_or_array_layers() != 1
        {
            return Err(FFX_ERROR_INVALID_ARGUMENT.into());
        }
        if self
            .texture_buffers
            .iter()
            .any(|backing| &backing.texture == texture)
        {
            return Ok(());
        }
        let scopes = CreationScopes::push(&self.device);
        let format = texture.format();
        let pipelines = self.texture_buffer_pipelines(format);
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("FidelityFX packed integer texels"),
            size: u64::from(texture.width()) * u64::from(texture.height()) * 4,
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_SRC
                | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let view = texture.create_view(&Default::default());
        let group = |pipeline: &wgpu::ComputePipeline| {
            self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("FidelityFX packed integer texture transfer"),
                layout: &pipeline.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: buffer.as_entire_binding(),
                    },
                ],
            })
        };
        let backing = TextureBuffer {
            texture: texture.clone(),
            to_buffer: group(&pipelines.to_buffer),
            to_texture: texture
                .usage()
                .contains(wgpu::TextureUsages::STORAGE_BINDING)
                .then(|| group(&pipelines.to_texture)),
            buffer,
        };
        scopes.check()?;
        self.texture_buffers.push(backing);
        Ok(())
    }

    /// WGSL cannot return a texture atomic's previous value. SPD's private
    /// single-row counter remains permanently backed by a buffer. Shared and
    /// two-dimensional integer textures retain their handles and synchronize
    /// packed texels around each buffer-backed pass, including SRV reads.
    /// Rg16Sint uses one word with signed X in low16 and signed Y in high16;
    /// Metal cannot read and write that texture format in one pass.
    fn back_buffer_bindings(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        job: &FfxComputeJobDescription,
    ) -> Result<(), JobFailure> {
        let effect = self.pipeline(&job.pipeline)?.effect;
        for resource in self.buffer_texture_resources(job, false)? {
            let r = self.resource(resource)?;
            let Object::Texture(texture) = &r.handle.object else {
                continue;
            };
            let texture = texture.clone();
            if matches!(effect, FfxEffect::Fsr2 | FfxEffect::Fsr3Upscaler)
                && !r.dynamic
                && texture.height() == 1
            {
                if texture.mip_level_count() != 1 || texture.depth_or_array_layers() != 1 {
                    return Err(FFX_ERROR_INVALID_ARGUMENT.into());
                }
                let block = texture
                    .format()
                    .block_copy_size(None)
                    .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
                let size = u64::from(texture.width() * block).next_multiple_of(4);
                let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some(&r.handle.name),
                    size,
                    usage: wgpu::BufferUsages::STORAGE
                        | wgpu::BufferUsages::COPY_SRC
                        | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                encoder.copy_texture_to_buffer(
                    texture.as_image_copy(),
                    wgpu::TexelCopyBufferInfo {
                        buffer: &buffer,
                        layout: Default::default(),
                    },
                    texture.size(),
                );
                let r = self.resources[resource.internal_index as usize]
                    .as_mut()
                    .unwrap();
                r.handle.object = Object::Buffer(buffer);
                r.bytes = size;
                if let Some(handle) = self.handles.get_mut(&r.handle_id) {
                    handle.object = r.handle.object.clone();
                }
            } else {
                self.create_texture_buffer(&texture)?;
                self.sync_texture_buffer(encoder, &texture, true)?;
            }
        }
        Ok(())
    }

    fn sync_texture_buffer(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
        to_buffer: bool,
    ) -> Result<(), FfxErrorCode> {
        let backing = self
            .texture_buffers
            .iter()
            .find(|backing| &backing.texture == texture)
            .unwrap();
        let pipelines = self
            .texture_buffer_pipelines
            .get(&texture.format())
            .unwrap();
        let group = if to_buffer {
            &backing.to_buffer
        } else {
            backing
                .to_texture
                .as_ref()
                .ok_or(FFX_ERROR_INVALID_ARGUMENT)?
        };
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("FidelityFX packed integer texture transfer"),
            timestamp_writes: None,
        });
        pass.set_pipeline(if to_buffer {
            &pipelines.to_buffer
        } else {
            &pipelines.to_texture
        });
        pass.set_bind_group(0, group, &[]);
        pass.dispatch_workgroups(texture.width().div_ceil(8), texture.height().div_ceil(8), 1);
        Ok(())
    }

    fn restore_buffer_bindings(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        job: &FfxComputeJobDescription,
    ) -> Result<(), FfxErrorCode> {
        for resource in self.buffer_texture_resources(job, true)? {
            if let Object::Texture(texture) = &self.resource(resource)?.handle.object {
                self.sync_texture_buffer(encoder, texture, false)?;
            }
        }
        Ok(())
    }
}

impl FfxInterface for FfxWgpuBackend {
    fn swap_chain_configure_frame_generation(
        &mut self,
        _config: &FfxFrameGenerationConfig,
    ) -> Result<(), FfxErrorCode> {
        // Presentation is this crate's own (`crate::present`).
        Err(FFX_ERROR_BACKEND_API_ERROR)
    }

    fn device(&self) -> FfxDevice {
        1
    }

    fn get_sdk_version(&mut self) -> FfxVersionNumber {
        ffx_sdk_make_version(
            FFX_SDK_VERSION_MAJOR,
            FFX_SDK_VERSION_MINOR,
            FFX_SDK_VERSION_PATCH,
        )
    }

    fn get_effect_gpu_memory_usage(
        &mut self,
        effect_context_id: u32,
    ) -> Result<FfxEffectMemoryUsage, FfxErrorCode> {
        let mut usage = FfxEffectMemoryUsage::default();
        for resource in self.resources.iter().flatten() {
            if resource.effect_context_id == effect_context_id && !resource.dynamic {
                usage.total_usage_in_bytes += resource.bytes;
                if resource.handle.description.flags & FFX_RESOURCE_FLAGS_ALIASABLE != 0 {
                    usage.aliasable_usage_in_bytes += resource.bytes;
                }
            }
        }
        Ok(usage)
    }

    fn create_backend_context(
        &mut self,
        effect: FfxEffect,
        _bindless_config: Option<&FfxEffectBindlessConfig>,
    ) -> Result<u32, FfxErrorCode> {
        let index = if let Some(index) = self.contexts.iter().position(Option::is_none) {
            self.contexts[index] = Some(EffectContext {
                jobs: Vec::new(),
                effect,
                dynamic: Vec::new(),
            });
            index
        } else {
            self.contexts.push(Some(EffectContext {
                jobs: Vec::new(),
                effect,
                dynamic: Vec::new(),
            }));
            self.contexts.len() - 1
        };
        u32::try_from(index).map_err(|_| FFX_ERROR_OUT_OF_RANGE)
    }

    fn get_device_capabilities(&mut self) -> Result<FfxDeviceCapabilities, FfxErrorCode> {
        let info = self.device.adapter_info();
        Ok(FfxDeviceCapabilities {
            // SDK-P6: wgpu cannot force a subgroup size, so do not report the
            // SM6.6 with which the SDK selects wave64 permutations.
            maximum_supported_shader_model: FfxShaderModel::ShaderModel6_2,
            wave_lane_count_min: info.subgroup_min_size,
            wave_lane_count_max: info.subgroup_max_size,
            fp16_supported: self.fp16,
            ..Default::default()
        })
    }

    fn destroy_backend_context(&mut self, effect_context_id: u32) -> Result<(), FfxErrorCode> {
        let context = self
            .contexts
            .get_mut(effect_context_id as usize)
            .and_then(Option::take)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        self.initializations
            .retain(|(owner, _)| *owner != effect_context_id);
        for index in context.dynamic {
            self.resources[index] = None;
            self.free_dynamic.push(index);
        }
        // Resources the effect did not destroy.
        for slot in &mut self.resources {
            if slot
                .as_ref()
                .is_some_and(|r| r.effect_context_id == effect_context_id)
                && let Some(resource) = slot.take()
            {
                self.handles.remove(&resource.handle_id);
            }
        }
        self.prune_texture_buffers();
        Ok(())
    }

    fn create_resource(
        &mut self,
        create_resource_description: &FfxCreateResourceDescription,
        effect_context_id: u32,
    ) -> Result<FfxResourceInternal, FfxErrorCode> {
        let d = create_resource_description;
        let description = d.resource_description;
        let effect = self
            .contexts
            .get(effect_context_id as usize)
            .and_then(Option::as_ref)
            .map(|context| context.effect);
        let widen_spd = effect == Some(FfxEffect::Fsr3Upscaler)
            && d.id == sp_fidelity::fsr3upscaler::resources::FFX_FSR3UPSCALER_RESOURCE_IDENTIFIER_SPD_MIPS;
        let mut allocation = *d;
        // Optical flow's optional 1D allocations still have Texture2D HLSL
        // bindings (ffx_opticalflow_callbacks_hlsl.h:209,250-265). wgpu
        // requires matching dimensions; retain the SDK description above.
        if effect == Some(FfxEffect::OpticalFlow)
            && description.r#type == FfxResourceType::Texture1D
        {
            allocation.resource_description.r#type = FfxResourceType::Texture2D;
        }
        let (object, bytes) = create_object(
            &self.device,
            &allocation,
            widen_spd.then_some(wgpu::TextureFormat::Rgba16Float),
        )?;
        let handle = Handle {
            object,
            description,
            name: d.name.to_owned(),
        };
        let handle_id = self.insert_handle(handle.clone());
        let resource = self.insert_static(Resource {
            handle,
            state: d.initial_state,
            effect_context_id,
            dynamic: false,
            handle_id,
            upload_row_pitch: None,
            bytes,
        });

        // Initial data: an upload resource at the next index (which
        // ffxSafeReleaseCopyResource releases) and a scheduled copy job.
        let init = d.init_data;
        let data = match init.r#type {
            FfxResourceInitDataType::Buffer => init.buffer[..init.size].to_vec(),
            FfxResourceInitDataType::Value => vec![init.value; init.size],
            FfxResourceInitDataType::Invalid | FfxResourceInitDataType::Uninitialized => {
                return Ok(resource);
            }
        };
        let (contents, row_pitch) = match &self.resource(resource)?.handle.object {
            Object::Buffer(buffer) => {
                let mut contents = data;
                contents.resize(usize::try_from(buffer.size()).unwrap(), 0);
                (contents, None)
            }
            Object::Texture(texture) => {
                // An R32G32_FLOAT UAV's texels gain zero .zw (`storage_texture_format`).
                let data = if texture.format() == wgpu::TextureFormat::Rgba32Float
                    && description.format == FfxSurfaceFormat::R32G32Float
                {
                    data.chunks(8)
                        .flat_map(|texel| texel.iter().copied().chain([0; 8]))
                        .collect()
                } else if texture.format() == wgpu::TextureFormat::Rgba16Float
                    && description.format == FfxSurfaceFormat::R16G16Float
                {
                    data.chunks(4)
                        .flat_map(|texel| texel.iter().copied().chain([0; 4]))
                        .collect()
                } else {
                    data
                };
                let block = texture.format().block_copy_size(None).unwrap_or(0);
                let row = (texture.width() * block) as usize;
                let pitch =
                    (texture.width() * block).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
                let rows = (texture.height() * texture.depth_or_array_layers()) as usize;
                let mut contents = vec![0; pitch as usize * rows];
                for (y, source) in data.chunks(row).take(rows).enumerate() {
                    let start = y * pitch as usize;
                    contents[start..start + source.len()].copy_from_slice(source);
                }
                (contents, Some(pitch))
            }
        };
        let name = format!("{} upload", d.name);
        let upload = buffer_init(
            &self.device,
            &wgpu::util::BufferInitDescriptor {
                label: Some(&name),
                contents: &contents,
                usage: wgpu::BufferUsages::COPY_SRC,
            },
        );
        let upload = Handle {
            object: Object::Buffer(upload),
            description,
            name,
        };
        let upload_handle_id = self.insert_handle(upload.clone());
        let src = self.insert_static(Resource {
            handle: upload,
            state: FFX_RESOURCE_STATE_COPY_SRC,
            effect_context_id,
            dynamic: false,
            handle_id: upload_handle_id,
            upload_row_pitch: row_pitch,
            bytes: contents.len() as u64,
        });
        self.initializations.push((
            effect_context_id,
            FfxGpuJobDescription {
                job_label: "Resource initialization".into(),
                descriptor: FfxGpuJobDescriptor::Copy(FfxCopyJobDescription {
                    src,
                    src_offset: 0,
                    dst: resource,
                    dst_offset: 0,
                    size: 0,
                }),
            },
        ));
        Ok(resource)
    }

    fn register_resource(
        &mut self,
        in_resource: &FfxResource,
        effect_context_id: u32,
    ) -> Result<FfxResourceInternal, FfxErrorCode> {
        if in_resource.resource == 0 {
            return Ok(FfxResourceInternal { internal_index: 0 });
        }
        let handle = self
            .handles
            .get(&in_resource.resource)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        let resource = Resource {
            handle: Handle {
                object: handle.object.clone(),
                description: in_resource.description,
                name: if in_resource.name.is_empty() {
                    handle.name.clone()
                } else {
                    in_resource.name.clone()
                },
            },
            state: in_resource.state,
            effect_context_id,
            dynamic: true,
            handle_id: in_resource.resource,
            upload_row_pitch: None,
            bytes: 0,
        };
        let context = self
            .contexts
            .get_mut(effect_context_id as usize)
            .and_then(Option::as_mut)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        let index = if let Some(index) = self.free_dynamic.pop() {
            self.resources[index] = Some(resource);
            index
        } else {
            self.resources.push(Some(resource));
            self.resources.len() - 1
        };
        context.dynamic.push(index);
        Ok(FfxResourceInternal {
            internal_index: i32::try_from(index).map_err(|_| FFX_ERROR_OUT_OF_RANGE)?,
        })
    }

    fn get_resource(&mut self, resource: FfxResourceInternal) -> FfxResource {
        match self.resource(resource) {
            Ok(r) => FfxResource {
                resource: r.handle_id,
                description: r.handle.description,
                state: r.state,
                name: r.handle.name.clone(),
            },
            Err(_) => FfxResource::default(),
        }
    }

    fn unregister_resources(
        &mut self,
        _command_list: FfxCommandList,
        effect_context_id: u32,
    ) -> Result<(), FfxErrorCode> {
        let context = self
            .contexts
            .get_mut(effect_context_id as usize)
            .and_then(Option::as_mut)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        context.jobs.clear();
        for index in context.dynamic.drain(..) {
            self.resources[index] = None;
            self.free_dynamic.push(index);
        }
        Ok(())
    }

    fn get_resource_description(
        &mut self,
        resource: FfxResourceInternal,
    ) -> FfxResourceDescription {
        self.resource(resource)
            .map(|r| r.handle.description)
            .unwrap_or_default()
    }

    fn destroy_resource(
        &mut self,
        resource: FfxResourceInternal,
        _effect_context_id: u32,
    ) -> Result<(), FfxErrorCode> {
        if let Some(slot) = usize::try_from(resource.internal_index)
            .ok()
            .and_then(|index| self.resources.get_mut(index))
            && slot.as_ref().is_some_and(|r| !r.dynamic)
            && let Some(r) = slot.take()
        {
            self.handles.remove(&r.handle_id);
        }
        self.prune_texture_buffers();
        Ok(())
    }

    fn stage_constant_buffer_data_func(
        &mut self,
        data: &[u32],
        constant_buffer: &mut FfxConstantBuffer,
    ) -> Result<(), FfxErrorCode> {
        constant_buffer.data = data.to_vec();
        constant_buffer.num_32bit_entries =
            u32::try_from(data.len()).map_err(|_| FFX_ERROR_INVALID_SIZE)?;
        Ok(())
    }

    fn create_pipeline(
        &mut self,
        effect: FfxEffect,
        pass: FfxPass,
        permutation_options: u32,
        pipeline_description: &FfxPipelineDescription<'_>,
        effect_context_id: u32,
    ) -> Result<FfxPipelineState, FfxErrorCode> {
        let blob = self.get_permutation_blob_by_index(
            effect,
            pass,
            pipeline_description.stage,
            permutation_options,
        )?;
        if blob.permutation.wave64 {
            // SDK-P6: not selected, because the backend reports SM6.2.
            return Err(FFX_ERROR_BACKEND_API_ERROR);
        }
        if pipeline_description.indirect_workload != 0 {
            // None of the effects here has one.
            return Err(FFX_ERROR_BACKEND_API_ERROR);
        }
        let spare = self.spare.iter().position(|spare| {
            (spare.effect, spare.pass, spare.permutation) == (effect, pass, permutation_options)
        });
        let record = match spare {
            Some(index) => Pipeline {
                effect_context_id,
                ..self.spare.swap_remove(index)
            },
            None => self.compile(
                &blob,
                effect,
                pass,
                permutation_options,
                pipeline_description,
                effect_context_id,
            )?,
        };
        let handle = if let Some(index) = self.pipelines.iter().position(Option::is_none) {
            self.pipelines[index] = Some(record);
            index + 1
        } else {
            self.pipelines.push(Some(record));
            self.pipelines.len()
        };
        // One binding per register and array index, as the DX12 backend
        // expands the blob's binding counts.
        let expand = |table: &[FfxShaderBlobBinding]| {
            table
                .iter()
                .flat_map(|b| {
                    (0..b.count).map(|array_index| FfxResourceBinding {
                        slot_index: b.binding,
                        array_index,
                        resource_identifier: 0,
                        name: b.name.into(),
                    })
                })
                .collect::<Vec<_>>()
        };
        Ok(FfxPipelineState {
            root_signature: handle,
            pass_id: pass,
            cmd_signature: 0,
            pipeline: handle,
            uav_texture_bindings: expand(blob.bound_uav_textures),
            srv_texture_bindings: expand(blob.bound_srv_textures),
            srv_buffer_bindings: expand(blob.bound_srv_buffers),
            uav_buffer_bindings: expand(blob.bound_uav_buffers),
            constant_buffer_bindings: expand(blob.bound_constant_buffers),
            name: pipeline_description.name.clone(),
            ..Default::default()
        })
    }

    fn get_permutation_blob_by_index(
        &self,
        effect_id: FfxEffect,
        pass_id: FfxPass,
        bind_stage: FfxBindStage,
        permutation_options: u32,
    ) -> Result<FfxShaderBlob, FfxErrorCode> {
        ffx_get_permutation_blob_by_index(effect_id, pass_id, bind_stage, permutation_options)
    }

    fn destroy_pipeline(
        &mut self,
        pipeline: &mut FfxPipelineState,
        _effect_context_id: u32,
    ) -> Result<(), FfxErrorCode> {
        if let Some(slot) = pipeline
            .pipeline
            .checked_sub(1)
            .and_then(|index| self.pipelines.get_mut(index))
        {
            let record = slot.take();
            if self.keep_pipelines {
                self.spare.extend(record.map(|record| Pipeline {
                    // They hold on to textures.
                    groups: RefCell::new(Vec::new()),
                    ..record
                }));
            }
        }
        self.output_variants.retain(|(original, _), variant| {
            if *original == pipeline.pipeline {
                self.pipelines[*variant] = None;
                false
            } else {
                true
            }
        });
        pipeline.pipeline = 0;
        pipeline.root_signature = 0;
        pipeline.cmd_signature = 0;
        Ok(())
    }

    fn schedule_gpu_job(&mut self, job: &FfxGpuJobDescription) -> Result<(), FfxErrorCode> {
        let owner = match &job.descriptor {
            FfxGpuJobDescriptor::Compute(compute) => {
                self.pipeline(&compute.pipeline)?.effect_context_id
            }
            FfxGpuJobDescriptor::ClearFloat(clear) => {
                self.resource(clear.target)?.effect_context_id
            }
            FfxGpuJobDescriptor::Copy(copy) => self.resource(copy.dst)?.effect_context_id,
            FfxGpuJobDescriptor::Barrier(barrier) => {
                self.resource(barrier.resource)?.effect_context_id
            }
            FfxGpuJobDescriptor::Discard(discard) => {
                self.resource(discard.target)?.effect_context_id
            }
        };
        let context = self
            .contexts
            .get_mut(owner as usize)
            .and_then(Option::as_mut)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        context.jobs.push(job.clone());
        Ok(())
    }

    fn execute_gpu_jobs(
        &mut self,
        command_list: FfxCommandList,
        effect_context_id: u32,
    ) -> Result<(), FfxErrorCode> {
        let context = self
            .contexts
            .get_mut(effect_context_id as usize)
            .and_then(Option::as_mut)
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        let frame_jobs = std::mem::take(&mut context.jobs);
        let slot = command_list
            .checked_sub(1)
            .filter(|index| self.command_lists.get(*index).is_some_and(Option::is_some))
            .ok_or(FFX_ERROR_INVALID_ARGUMENT)?;
        let mut encoder = self.command_lists[slot].take().unwrap();
        let jobs = if self.initializations.is_empty() {
            frame_jobs
        } else {
            self.initializations
                .drain(..)
                .map(|(_, job)| job)
                .chain(frame_jobs)
                .collect()
        };
        let (upload, constants) = self.stage_constants(&jobs);
        // The first failing job stops the rest (SDK-P28), so the encoder
        // holds nothing it could not record.
        let mut failure = None;
        for (job, constants) in jobs.iter().zip(&constants) {
            if let FfxGpuJobDescriptor::Compute(compute) = &job.descriptor
                && let Err(error) = self.prepare_output_pipeline(compute)
            {
                failure = Some((job, error));
                break;
            }
            if let FfxGpuJobDescriptor::Compute(compute) = &job.descriptor
                && let Err(error) = self.back_buffer_bindings(&mut encoder, compute)
            {
                failure = Some((job, error));
                break;
            }
            let result = match &job.descriptor {
                // wgpu tracks transitions between the separate compute passes.
                // Discard only makes previous contents undefined in the SDK;
                // this backend does not alias allocations, so no command is needed.
                FfxGpuJobDescriptor::Barrier(_) | FfxGpuJobDescriptor::Discard(_) => Ok(()),
                FfxGpuJobDescriptor::ClearFloat(clear) => self.execute_clear(&mut encoder, clear),
                FfxGpuJobDescriptor::Copy(copy) => self
                    .execute_copy(&mut encoder, copy)
                    .map_err(JobFailure::from),
                FfxGpuJobDescriptor::Compute(compute) => {
                    self.execute_compute(&mut encoder, compute, upload.as_ref(), constants)
                }
            };
            if let Err(error) = result {
                failure = Some((job, error));
                break;
            }
            if let FfxGpuJobDescriptor::Compute(compute) = &job.descriptor
                && let Err(error) = self.restore_buffer_bindings(&mut encoder, compute)
            {
                failure = Some((job, JobFailure::from(error)));
                break;
            }
        }
        self.command_lists[slot] = Some(encoder);
        let Some((job, failure)) = failure else {
            return Ok(());
        };
        self.job_error.get_or_insert_with(|| FfxWgpuJobError {
            code: failure.code,
            message: failure
                .rejection
                .unwrap_or_else(|| format!("the backend refused job '{}'", job.job_label)),
        });
        Err(failure.code)
    }
}

/// `GetFfxResourceDescriptionDX12` for a wgpu texture.
pub(super) fn ffx_get_resource_description_wgpu(texture: &wgpu::Texture) -> FfxResourceDescription {
    let usage = texture.usage();
    let mut ffx_usage = FFX_RESOURCE_USAGE_READ_ONLY;
    if usage.contains(wgpu::TextureUsages::STORAGE_BINDING) {
        ffx_usage |= FFX_RESOURCE_USAGE_UAV;
    }
    if usage.contains(wgpu::TextureUsages::RENDER_ATTACHMENT) {
        ffx_usage |= if texture.format().is_depth_stencil_format() {
            FFX_RESOURCE_USAGE_DEPTHTARGET
        } else {
            FFX_RESOURCE_USAGE_RENDERTARGET
        };
    }
    FfxResourceDescription {
        r#type: match texture.dimension() {
            wgpu::TextureDimension::D1 => FfxResourceType::Texture1D,
            wgpu::TextureDimension::D2 => FfxResourceType::Texture2D,
            wgpu::TextureDimension::D3 => FfxResourceType::Texture3D,
        },
        format: surface_format(texture.format()),
        width: texture.width(),
        height: texture.height(),
        depth: texture.depth_or_array_layers(),
        mip_count: texture.mip_level_count(),
        flags: FFX_RESOURCE_FLAGS_NONE,
        usage: ffx_usage,
    }
}

/// The wgpu object for a resource description, and its size in bytes.
fn create_object(
    device: &wgpu::Device,
    d: &FfxCreateResourceDescription,
    format_override: Option<wgpu::TextureFormat>,
) -> Result<(Object, u64), FfxErrorCode> {
    let description = d.resource_description;
    if description.r#type == FfxResourceType::Buffer {
        // `width` is the buffer size; storage buffers are whole words.
        let size = u64::from(description.width.max(1)).next_multiple_of(4);
        let mut usage = wgpu::BufferUsages::STORAGE
            | wgpu::BufferUsages::COPY_SRC
            | wgpu::BufferUsages::COPY_DST;
        if description.usage & FFX_RESOURCE_USAGE_INDIRECT != 0 {
            usage |= wgpu::BufferUsages::INDIRECT;
        }
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(d.name),
            size,
            usage,
            mapped_at_creation: false,
        });
        return Ok((Object::Buffer(buffer), size));
    }
    let format = format_override
        .map(Ok)
        .unwrap_or_else(|| storage_texture_format(&description))?;
    let (dimension, layers) = match description.r#type {
        FfxResourceType::Texture1D => (wgpu::TextureDimension::D1, 1),
        FfxResourceType::Texture2D => (wgpu::TextureDimension::D2, 1),
        FfxResourceType::TextureCube => (wgpu::TextureDimension::D2, 6),
        FfxResourceType::Texture3D => (wgpu::TextureDimension::D3, description.depth.max(1)),
        FfxResourceType::Buffer => unreachable!(),
    };
    let size = wgpu::Extent3d {
        width: description.width,
        height: description.height,
        depth_or_array_layers: layers,
    };
    let mip_level_count = if description.mip_count == 0 {
        size.max_mips(dimension)
    } else {
        description.mip_count
    };
    let mut usage = wgpu::TextureUsages::TEXTURE_BINDING
        | wgpu::TextureUsages::COPY_SRC
        | wgpu::TextureUsages::COPY_DST;
    if description.usage & FFX_RESOURCE_USAGE_UAV != 0 {
        usage |= wgpu::TextureUsages::STORAGE_BINDING;
        // The SDK's `Interlocked*` on 32-bit integer UAVs (FSR2's
        // reconstructed depth) are WGSL texture atomics, which wgpu's Metal
        // backend only performs on a texture created for them.
        if matches!(
            format,
            wgpu::TextureFormat::R32Uint | wgpu::TextureFormat::R32Sint
        ) {
            usage |= wgpu::TextureUsages::STORAGE_ATOMIC;
        }
    }
    if description.usage & (FFX_RESOURCE_USAGE_RENDERTARGET | FFX_RESOURCE_USAGE_DEPTHTARGET) != 0 {
        usage |= wgpu::TextureUsages::RENDER_ATTACHMENT;
    }
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(d.name),
        size,
        mip_level_count,
        sample_count: 1,
        dimension,
        format,
        usage,
        view_formats: &[],
    });
    let block = u64::from(format.block_copy_size(None).unwrap_or(0));
    let bytes = (0..mip_level_count)
        .map(|mip| {
            let level = size.mip_level_size(mip, dimension);
            u64::from(level.width)
                * u64::from(level.height)
                * u64::from(level.depth_or_array_layers)
                * block
        })
        .sum();
    Ok((Object::Texture(texture), bytes))
}

/// Binding types of the port's WGSL, reflected with naga.
struct Reflection {
    module: naga::Module,
    /// Textures that the entry point samples with a filtering sampler.
    filtered: Vec<naga::Handle<naga::GlobalVariable>>,
}

impl Reflection {
    fn new(source: &str) -> Result<Self, FfxErrorCode> {
        let module =
            naga::front::wgsl::parse_str(source).map_err(|_| FFX_ERROR_BACKEND_API_ERROR)?;
        let info = naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::all(),
        )
        .validate(&module)
        .map_err(|_| FFX_ERROR_BACKEND_API_ERROR)?;
        let entry = module
            .entry_points
            .iter()
            .position(|e| e.name == FFX_WGSL_ENTRY_POINT)
            .ok_or(FFX_ERROR_BACKEND_API_ERROR)?;
        let filtered = info
            .get_entry_point(entry)
            .sampling_set
            .iter()
            .filter(|key| {
                !matches!(
                    module.types[module.global_variables[key.sampler].ty].inner,
                    naga::TypeInner::Sampler { comparison: true }
                )
            })
            .map(|key| key.image)
            .collect();
        Ok(Self { module, filtered })
    }

    /// The layout type, array count and (for a uniform) size of group 0's
    /// `binding`.
    fn binding(
        &self,
        binding: u32,
    ) -> Result<(wgpu::BindingType, Option<NonZeroU32>, Option<u64>), FfxErrorCode> {
        let (handle, global) = self
            .module
            .global_variables
            .iter()
            .find(|(_, g)| {
                g.binding
                    .as_ref()
                    .is_some_and(|b| b.group == 0 && b.binding == binding)
            })
            .ok_or(FFX_ERROR_BACKEND_API_ERROR)?;
        let mut ty = &self.module.types[global.ty].inner;
        let mut count = None;
        if let naga::TypeInner::BindingArray { base, size } = ty {
            let naga::ArraySize::Constant(size) = size else {
                return Err(FFX_ERROR_BACKEND_API_ERROR);
            };
            count = Some(*size);
            ty = &self.module.types[*base].inner;
        }
        let buffer = |ty| wgpu::BindingType::Buffer {
            ty,
            has_dynamic_offset: false,
            min_binding_size: None,
        };
        let binding_type = match (global.space, ty) {
            (naga::AddressSpace::Uniform, _) => {
                let size = u64::from(ty.size(self.module.to_ctx()));
                return Ok((buffer(wgpu::BufferBindingType::Uniform), count, Some(size)));
            }
            (naga::AddressSpace::Storage { access }, _) => {
                buffer(wgpu::BufferBindingType::Storage {
                    read_only: !access.contains(naga::StorageAccess::STORE),
                })
            }
            (_, naga::TypeInner::Sampler { comparison }) => {
                wgpu::BindingType::Sampler(if *comparison {
                    wgpu::SamplerBindingType::Comparison
                } else {
                    wgpu::SamplerBindingType::Filtering
                })
            }
            (
                _,
                naga::TypeInner::Image {
                    dim,
                    arrayed,
                    class,
                },
            ) => {
                let view_dimension = match (dim, arrayed) {
                    (naga::ImageDimension::D1, _) => wgpu::TextureViewDimension::D1,
                    (naga::ImageDimension::D2, false) => wgpu::TextureViewDimension::D2,
                    (naga::ImageDimension::D2, true) => wgpu::TextureViewDimension::D2Array,
                    (naga::ImageDimension::D3, _) => wgpu::TextureViewDimension::D3,
                    (naga::ImageDimension::Cube, false) => wgpu::TextureViewDimension::Cube,
                    (naga::ImageDimension::Cube, true) => wgpu::TextureViewDimension::CubeArray,
                };
                match class {
                    naga::ImageClass::Sampled { kind, multi } => wgpu::BindingType::Texture {
                        sample_type: match kind {
                            naga::ScalarKind::Uint => wgpu::TextureSampleType::Uint,
                            naga::ScalarKind::Sint => wgpu::TextureSampleType::Sint,
                            _ => wgpu::TextureSampleType::Float {
                                filterable: self.filtered.contains(&handle),
                            },
                        },
                        view_dimension,
                        multisampled: *multi,
                    },
                    naga::ImageClass::Depth { multi } => wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension,
                        multisampled: *multi,
                    },
                    naga::ImageClass::Storage { format, access } => {
                        let load = access.contains(naga::StorageAccess::LOAD);
                        let store = access.contains(naga::StorageAccess::STORE);
                        let atomic = access.contains(naga::StorageAccess::ATOMIC);
                        wgpu::BindingType::StorageTexture {
                            access: match (atomic, load, store) {
                                (true, _, _) => wgpu::StorageTextureAccess::Atomic,
                                (false, true, true) => wgpu::StorageTextureAccess::ReadWrite,
                                (false, false, true) => wgpu::StorageTextureAccess::WriteOnly,
                                _ => wgpu::StorageTextureAccess::ReadOnly,
                            },
                            format: wgpu_naga_bridge::map_storage_format_from_naga(*format),
                            view_dimension,
                        }
                    }
                    naga::ImageClass::External => return Err(FFX_ERROR_BACKEND_API_ERROR),
                }
            }
            _ => return Err(FFX_ERROR_BACKEND_API_ERROR),
        };
        Ok((binding_type, count, None))
    }
}

fn sampler(
    description: &FfxSamplerDescription,
) -> Result<wgpu::SamplerDescriptor<'static>, FfxErrorCode> {
    let address = |mode| match mode {
        FfxAddressMode::Wrap => Ok(wgpu::AddressMode::Repeat),
        FfxAddressMode::Mirror => Ok(wgpu::AddressMode::MirrorRepeat),
        FfxAddressMode::Clamp => Ok(wgpu::AddressMode::ClampToEdge),
        FfxAddressMode::Border => Ok(wgpu::AddressMode::ClampToBorder),
        FfxAddressMode::MirrorOnce => Err(FFX_ERROR_INVALID_ENUM),
    };
    let (filter, mipmap_filter) = match description.filter {
        FfxFilterType::MinMagMipPoint => {
            (wgpu::FilterMode::Nearest, wgpu::MipmapFilterMode::Nearest)
        }
        FfxFilterType::MinMagMipLinear => {
            (wgpu::FilterMode::Linear, wgpu::MipmapFilterMode::Linear)
        }
        FfxFilterType::MinMagLinearMipPoint => {
            (wgpu::FilterMode::Linear, wgpu::MipmapFilterMode::Nearest)
        }
    };
    Ok(wgpu::SamplerDescriptor {
        label: Some("FfxSamplerDescription"),
        address_mode_u: address(description.address_mode_u)?,
        address_mode_v: address(description.address_mode_v)?,
        address_mode_w: address(description.address_mode_w)?,
        mag_filter: filter,
        min_filter: filter,
        mipmap_filter,
        ..Default::default()
    })
}

/// The WGSL storage format of a clear target.
fn storage_format_name(format: wgpu::TextureFormat) -> Option<&'static str> {
    use wgpu::TextureFormat as T;
    Some(match format {
        T::R32Uint => "r32uint",
        T::R8Uint => "r8uint",
        T::Rg16Sint => "rg16sint",
        T::Rgba32Float => "rgba32float",
        T::Rgba16Float => "rgba16float",
        T::Rg32Float => "rg32float",
        T::Rg16Float => "rg16float",
        T::R32Float => "r32float",
        T::R16Float => "r16float",
        T::Rg11b10Ufloat => "rg11b10ufloat",
        T::Rgb10a2Unorm => "rgb10a2unorm",
        T::Rgba8Unorm => "rgba8unorm",
        T::Rgba8Snorm => "rgba8snorm",
        T::Bgra8Unorm => "bgra8unorm",
        T::Rg8Unorm => "rg8unorm",
        T::R8Unorm => "r8unorm",
        T::R16Unorm => "r16unorm",
        T::R16Snorm => "r16snorm",
        _ => return None,
    })
}

/// The wgpu format of a texture the effect creates: an `R32G32_FLOAT` UAV is
/// `Rgba32Float`, whose `.xy` the port reads and writes, because Metal has no
/// read-write `Rg32Float` storage texture and FSR2 reads and writes
/// `FSR2_AutoExposure` (`ffx_fsr2_callbacks_hlsl.h:467`, `:898`, `:907`).
/// SRV readers of the texture use its `.xy` as well.
fn storage_texture_format(
    description: &FfxResourceDescription,
) -> Result<wgpu::TextureFormat, FfxErrorCode> {
    if description.format == FfxSurfaceFormat::R32G32Float
        && description.usage & FFX_RESOURCE_USAGE_UAV != 0
    {
        return Ok(wgpu::TextureFormat::Rgba32Float);
    }
    texture_format(description.format).ok_or(FFX_ERROR_INVALID_ENUM)
}

/// `FfxSurfaceFormat` to wgpu. The typeless formats and `Unknown` have no
/// wgpu equivalent.
fn texture_format(format: FfxSurfaceFormat) -> Option<wgpu::TextureFormat> {
    use FfxSurfaceFormat as F;
    use wgpu::TextureFormat as T;
    Some(match format {
        F::R32G32B32A32Uint => T::Rgba32Uint,
        F::R32G32B32A32Float => T::Rgba32Float,
        F::R16G16B16A16Float => T::Rgba16Float,
        F::R32G32Float => T::Rg32Float,
        F::R8Uint => T::R8Uint,
        F::R32Uint => T::R32Uint,
        F::R8G8B8A8Unorm => T::Rgba8Unorm,
        F::R8G8B8A8Snorm => T::Rgba8Snorm,
        F::R8G8B8A8Srgb => T::Rgba8UnormSrgb,
        F::B8G8R8A8Unorm => T::Bgra8Unorm,
        F::B8G8R8A8Srgb => T::Bgra8UnormSrgb,
        F::R11G11B10Float => T::Rg11b10Ufloat,
        F::R10G10B10A2Unorm => T::Rgb10a2Unorm,
        F::R16G16Float => T::Rg16Float,
        F::R16G16Uint => T::Rg16Uint,
        F::R16G16Sint => T::Rg16Sint,
        F::R16Float => T::R16Float,
        F::R16Uint => T::R16Uint,
        F::R16Unorm => T::R16Unorm,
        F::R16Snorm => T::R16Snorm,
        F::R8Unorm => T::R8Unorm,
        F::R8G8Unorm => T::Rg8Unorm,
        F::R8G8Uint => T::Rg8Uint,
        F::R32Float => T::R32Float,
        F::R9G9B9E5Sharedexp => T::Rgb9e5Ufloat,
        _ => return None,
    })
}

/// wgpu to `FfxSurfaceFormat`; `Unknown` where the SDK has no equivalent.
fn surface_format(format: wgpu::TextureFormat) -> FfxSurfaceFormat {
    use FfxSurfaceFormat as F;
    use wgpu::TextureFormat as T;
    match format {
        T::Rgba32Uint => F::R32G32B32A32Uint,
        T::Rgba32Float => F::R32G32B32A32Float,
        T::Rgba16Float => F::R16G16B16A16Float,
        T::Rg32Float => F::R32G32Float,
        T::R8Uint => F::R8Uint,
        T::R32Uint => F::R32Uint,
        T::Rgba8Unorm => F::R8G8B8A8Unorm,
        T::Rgba8Snorm => F::R8G8B8A8Snorm,
        T::Rgba8UnormSrgb => F::R8G8B8A8Srgb,
        T::Bgra8Unorm => F::B8G8R8A8Unorm,
        T::Bgra8UnormSrgb => F::B8G8R8A8Srgb,
        T::Rg11b10Ufloat => F::R11G11B10Float,
        T::Rgb10a2Unorm => F::R10G10B10A2Unorm,
        T::Rg16Float => F::R16G16Float,
        T::Rg16Uint => F::R16G16Uint,
        T::Rg16Sint => F::R16G16Sint,
        T::R16Float => F::R16Float,
        T::R16Uint => F::R16Uint,
        T::R16Unorm => F::R16Unorm,
        T::R16Snorm => F::R16Snorm,
        T::R8Unorm => F::R8Unorm,
        T::Rg8Unorm => F::R8G8Unorm,
        T::Rg8Uint => F::R8G8Uint,
        T::R32Float | T::Depth32Float => F::R32Float,
        T::Rgb9e5Ufloat => F::R9G9B9E5Sharedexp,
        _ => F::Unknown,
    }
}

/// Rewrites what naga 30 cannot translate.
///
/// - SPIR-V: a pointer to a struct member as a function argument panics
///   (<https://github.com/gfx-rs/wgpu/issues/6875>). The two calls that pass one get a copy that is
///   written back.
/// - HLSL: asking two storage textures with the same HLSL type but different formats for their
///   size emits the helper function twice, which DXC rejects. The sizes only guard accesses outside
///   the texture, which Direct3D itself discards (writes) or answers with zero (reads), so they are
///   replaced by a size nothing is outside of.
fn naga_workarounds(source: String, backend: wgpu::Backend) -> String {
    let mut source = source;
    for (call, replacement) in [
        (
            "RectificationBoxAddSample_b_RectificationBox_f32x3_f32(bInitialSample, &((*data).clippingBox), fSamples[iSampleIndex], fBoxSampleWeight);",
            "var fSampledBox = (*data).clippingBox;\n\
             RectificationBoxAddSample_b_RectificationBox_f32x3_f32(bInitialSample, &fSampledBox, fSamples[iSampleIndex], fBoxSampleWeight);\n\
             (*data).clippingBox = fSampledBox;",
        ),
        (
            "RectificationBoxComputeVarianceBoxData_RectificationBox(&((*data).clippingBox));",
            "var fVarianceBox = (*data).clippingBox;\n\
             RectificationBoxComputeVarianceBoxData_RectificationBox(&fVarianceBox);\n\
             (*data).clippingBox = fVarianceBox;",
        ),
    ] {
        source = source.replace(call, replacement);
    }
    if backend != wgpu::Backend::Dx12 {
        return source;
    }
    let mut out = String::with_capacity(source.len());
    let mut rest = source.as_str();
    while let Some(at) = rest.find("textureDimensions(rw_") {
        let Some(length) = rest[at..].find(')') else {
            break;
        };
        out.push_str(&rest[..at]);
        out.push_str("vec2<u32>(16384u)");
        rest = &rest[at + length + 1..];
    }
    out + rest
}

#[cfg(test)]
mod tests {
    use super::*;

    /// They are exact matches: in another version of sp-fidelity they may be none.
    #[test]
    fn workarounds_fit_the_shaders() {
        let mut rewritten = 0;
        for (effect, passes) in [
            (FfxEffect::Fsr3Upscaler, 11),
            (FfxEffect::FrameInterpolation, 11),
            (FfxEffect::OpticalFlow, 7),
        ] {
            for pass in 0..passes {
                let Ok(blob) = ffx_get_permutation_blob_by_index(
                    effect,
                    pass,
                    FFX_BIND_COMPUTE_SHADER_STAGE,
                    0,
                ) else {
                    continue;
                };
                let Some(source) = ffx_get_wgsl_source(&blob) else {
                    continue;
                };
                for backend in [wgpu::Backend::Vulkan, wgpu::Backend::Dx12] {
                    let result = naga_workarounds(source.clone(), backend);
                    assert!(
                        !result.contains("(*data).clippingBox)"),
                        "{effect:?} {pass}"
                    );
                    if backend == wgpu::Backend::Vulkan {
                        rewritten += result.matches("(*data).clippingBox = f").count();
                    } else {
                        assert!(!result.contains("textureDimensions(rw_"));
                    }
                }
            }
        }
        assert!(rewritten >= 2, "{rewritten}");
    }

    #[test]
    fn pointers_to_members_become_copies() {
        let source =
            "RectificationBoxComputeVarianceBoxData_RectificationBox(&((*data).clippingBox));";
        let rewritten = naga_workarounds(source.into(), wgpu::Backend::Vulkan);
        assert!(!rewritten.contains("&((*data)"));
        assert!(rewritten.ends_with("(*data).clippingBox = fVarianceBox;"));
    }

    #[test]
    fn storage_texture_sizes_are_only_replaced_on_dx12() {
        let source = "if (outside(p, textureDimensions(rw_a))) { textureDimensions(r_b) }";
        assert_eq!(
            naga_workarounds(source.into(), wgpu::Backend::Vulkan),
            source
        );
        assert_eq!(
            naga_workarounds(source.into(), wgpu::Backend::Dx12),
            "if (outside(p, vec2<u32>(16384u))) { textureDimensions(r_b) }"
        );
    }
}
