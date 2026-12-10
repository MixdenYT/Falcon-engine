//! A stand-in for NGX, for tests without an NVIDIA GPU.
//!
//! It has NGX's functions and copies where NGX would run a network: Super Resolution scales its
//! input up, Frame Generation repeats the rendered frame. That runs everything of this crate around
//! the networks: creating features, describing textures, the states they are in, and the order of
//! what goes to the GPU. What it cannot show is what the networks make of their parameters.
//!
//! In unit tests, and in anything built with `RUSTFLAGS="--cfg dlss_stub"`, its functions take the
//! place of the library's.
#![allow(non_snake_case, clippy::missing_safety_doc)]

use std::collections::HashMap;
use std::ffi::{CStr, c_char, c_int, c_uint, c_ulonglong, c_void};
use std::sync::Mutex;

use ash::vk;

use super::ffi::{FEATURE_FRAME_GENERATION, Handle, NgxResult, Parameter, ResourceVk, SUCCESS};
use super::params;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Value {
    U64(u64),
    U32(u32),
    I32(i32),
    F32(f32),
    Pointer(usize),
}

type Values = HashMap<String, Value>;

/// Scalars every evaluation was given, oldest first.
pub(super) static EVALUATIONS: Mutex<Vec<(c_int, Values)>> = Mutex::new(Vec::new());

struct Device {
    device: vk::Device,
    get_device_proc_addr: vk::PFN_vkGetDeviceProcAddr,
}

static DEVICE: Mutex<Option<Device>> = Mutex::new(None);

unsafe fn values<'a>(parameters: *mut Parameter) -> &'a mut Values {
    // SAFETY: made by `allocate`.
    unsafe { &mut *parameters.cast::<Values>() }
}

unsafe fn set(parameters: *mut Parameter, name: *const c_char, value: Value) {
    // SAFETY: the caller passes a NUL-terminated name.
    unsafe {
        let name = CStr::from_ptr(name).to_string_lossy().into_owned();
        values(parameters).insert(name, value);
    }
}

unsafe fn get(parameters: *mut Parameter, name: &CStr) -> Option<Value> {
    // SAFETY: see `values`.
    unsafe { values(parameters).get(name.to_str().ok()?).copied() }
}

unsafe fn pointer(parameters: *mut Parameter, name: &CStr) -> *mut c_void {
    // SAFETY: see `values`.
    match unsafe { get(parameters, name) } {
        Some(Value::Pointer(pointer)) => pointer as *mut c_void,
        _ => std::ptr::null_mut(),
    }
}

unsafe fn allocate(out: *mut *mut Parameter) -> NgxResult {
    // SAFETY: the caller passes somewhere to write to.
    unsafe { *out = Box::into_raw(Box::new(Values::new())).cast() };
    SUCCESS
}

unsafe fn capabilities(out: *mut *mut Parameter) -> NgxResult {
    // SAFETY: as above.
    unsafe {
        allocate(out);
        let callback = optimal_settings as *const () as usize;
        for (name, value) in [
            (params::SUPER_SAMPLING_AVAILABLE, Value::I32(1)),
            (params::FG_AVAILABLE, Value::I32(1)),
            (params::FG_MULTI_FRAME_COUNT_MAX, Value::U32(3)),
            (params::OPTIMAL_SETTINGS_CALLBACK, Value::Pointer(callback)),
        ] {
            set(*out, name.as_ptr(), value);
        }
    }
    SUCCESS
}

unsafe extern "C" fn optimal_settings(parameters: *mut Parameter) -> NgxResult {
    // SAFETY: called with the capabilities.
    unsafe {
        for (from, to) in [
            (params::WIDTH, params::OUT_WIDTH),
            (params::HEIGHT, params::OUT_HEIGHT),
        ] {
            let Some(Value::U32(size)) = get(parameters, from) else {
                return 0xBAD0_0005;
            };
            set(parameters, to.as_ptr(), Value::U32(size / 2));
        }
    }
    SUCCESS
}

unsafe fn destroy(parameters: *mut Parameter) -> NgxResult {
    // SAFETY: made by `allocate`, and destroyed once.
    drop(unsafe { Box::from_raw(parameters.cast::<Values>()) });
    SUCCESS
}

unsafe fn create(feature: c_int, handle: *mut *mut Handle) -> NgxResult {
    // SAFETY: the caller passes somewhere to write to.
    unsafe { *handle = Box::into_raw(Box::new(feature)).cast() };
    SUCCESS
}

unsafe fn release(handle: *mut Handle) -> NgxResult {
    // SAFETY: made by `create`, and released once.
    drop(unsafe { Box::from_raw(handle.cast::<c_int>()) });
    SUCCESS
}

/// Notes the evaluation; the parameters of its source and its destination.
unsafe fn note(
    handle: *const Handle,
    parameters: *mut Parameter,
) -> (&'static CStr, &'static CStr) {
    // SAFETY: made by `create` and `allocate`.
    let feature = unsafe { *handle.cast::<c_int>() };
    let values = unsafe { values(parameters) }.clone();
    EVALUATIONS.lock().unwrap().push((feature, values));
    if feature == FEATURE_FRAME_GENERATION {
        (params::FG_BACKBUFFER, params::FG_OUTPUT_INTERPOLATED)
    } else {
        (params::COLOR, params::OUTPUT)
    }
}

macro_rules! setter {
    ($name:ident, $type:ty, $value:expr) => {
        #[unsafe(no_mangle)]
        unsafe extern "C" fn $name(p: *mut Parameter, name: *const c_char, value: $type) {
            // SAFETY: as NGX's.
            unsafe { set(p, name, $value(value)) }
        }
    };
}

setter!(NVSDK_NGX_Parameter_SetULL, c_ulonglong, Value::U64);
setter!(NVSDK_NGX_Parameter_SetF, f32, Value::F32);
setter!(NVSDK_NGX_Parameter_SetUI, c_uint, Value::U32);
setter!(NVSDK_NGX_Parameter_SetI, c_int, Value::I32);
setter!(NVSDK_NGX_Parameter_SetVoidPointer, *mut c_void, |p| {
    Value::Pointer(p as usize)
});

macro_rules! getter {
    ($name:ident, $type:ty, $pattern:pat => $value:expr) => {
        #[unsafe(no_mangle)]
        unsafe extern "C" fn $name(
            p: *mut Parameter,
            name: *const c_char,
            out: *mut $type,
        ) -> NgxResult {
            // SAFETY: as NGX's.
            unsafe {
                match get(p, CStr::from_ptr(name)) {
                    Some($pattern) => {
                        *out = $value;
                        SUCCESS
                    }
                    _ => 0xBAD0_0010,
                }
            }
        }
    };
}

getter!(NVSDK_NGX_Parameter_GetI, c_int, Value::I32(v) => v);
getter!(NVSDK_NGX_Parameter_GetUI, c_uint, Value::U32(v) => v);
getter!(NVSDK_NGX_Parameter_GetVoidPointer, *mut c_void, Value::Pointer(v) => v as *mut c_void);

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_GetFeatureInstanceExtensionRequirements(
    _info: *const c_void,
    count: *mut u32,
    _extensions: *mut *mut vk::ExtensionProperties,
) -> NgxResult {
    // SAFETY: as NGX's.
    unsafe { *count = 0 };
    SUCCESS
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_GetFeatureDeviceExtensionRequirements(
    _instance: vk::Instance,
    _physical_device: vk::PhysicalDevice,
    _info: *const c_void,
    count: *mut u32,
    _extensions: *mut *mut vk::ExtensionProperties,
) -> NgxResult {
    // SAFETY: as NGX's.
    unsafe { *count = 0 };
    SUCCESS
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_Init_with_ProjectID(
    project_id: *const c_char,
    _engine_type: c_int,
    _engine_version: *const c_char,
    _data_path: *const c_void,
    _instance: vk::Instance,
    _physical_device: vk::PhysicalDevice,
    device: vk::Device,
    _get_instance_proc_addr: vk::PFN_vkGetInstanceProcAddr,
    get_device_proc_addr: vk::PFN_vkGetDeviceProcAddr,
    common: *const super::ffi::FeatureCommonInfo,
    _sdk_version: c_int,
) -> NgxResult {
    // SAFETY: as NGX's.
    unsafe {
        assert_eq!(CStr::from_ptr(project_id).count_bytes(), 36);
        if let Some(log) = (*common).logging.callback {
            log(c"a stand-in for NGX".as_ptr(), 1, 0);
        }
    }
    *DEVICE.lock().unwrap() = Some(Device {
        device,
        get_device_proc_addr,
    });
    SUCCESS
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_Shutdown1(_device: vk::Device) -> NgxResult {
    SUCCESS
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_AllocateParameters(out: *mut *mut Parameter) -> NgxResult {
    unsafe { allocate(out) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_GetCapabilityParameters(
    out: *mut *mut Parameter,
) -> NgxResult {
    unsafe { capabilities(out) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_DestroyParameters(p: *mut Parameter) -> NgxResult {
    unsafe { destroy(p) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_CreateFeature1(
    device: vk::Device,
    commands: vk::CommandBuffer,
    feature: c_int,
    _parameters: *mut Parameter,
    handle: *mut *mut Handle,
) -> NgxResult {
    assert!(device != vk::Device::null() && commands != vk::CommandBuffer::null());
    unsafe { create(feature, handle) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_ReleaseFeature(handle: *mut Handle) -> NgxResult {
    unsafe { release(handle) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn NVSDK_NGX_VULKAN_EvaluateFeature_C(
    commands: vk::CommandBuffer,
    handle: *const Handle,
    parameters: *mut Parameter,
    _progress: *mut c_void,
) -> NgxResult {
    // SAFETY: the parameters point to descriptions that live as long as the call; the rest is
    // Vulkan, with the layouts NGX is documented to be given.
    unsafe {
        let (from, to) = note(handle, parameters);
        let from = &*pointer(parameters, from).cast::<ResourceVk>();
        let to = &*pointer(parameters, to).cast::<ResourceVk>();
        assert!(to.read_write && !from.read_write);
        let guard = DEVICE.lock().unwrap();
        let device = guard.as_ref().unwrap();
        let load = |name: &CStr| {
            std::mem::transmute((device.get_device_proc_addr)(device.device, name.as_ptr()))
        };
        let functions = ash::DeviceFnV1_0::load(|name| load(name));
        let barrier = |old, new, src, dst| {
            vk::ImageMemoryBarrier::default()
                .image(from.image.image)
                .subresource_range(from.image.range)
                .old_layout(old)
                .new_layout(new)
                .src_access_mask(src)
                .dst_access_mask(dst)
        };
        let transition = |barrier: vk::ImageMemoryBarrier| {
            (functions.cmd_pipeline_barrier)(
                commands,
                vk::PipelineStageFlags::ALL_COMMANDS,
                vk::PipelineStageFlags::ALL_COMMANDS,
                vk::DependencyFlags::empty(),
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
                1,
                &barrier,
            );
        };
        let memory_barrier = |barrier: vk::MemoryBarrier, from, to| {
            (functions.cmd_pipeline_barrier)(
                commands,
                from,
                to,
                vk::DependencyFlags::empty(),
                1,
                &barrier,
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
            );
        };
        let readable = vk::ImageLayout::SHADER_READ_ONLY_OPTIMAL;
        let source = vk::ImageLayout::TRANSFER_SRC_OPTIMAL;
        let (read, copy) = (vk::AccessFlags::SHADER_READ, vk::AccessFlags::TRANSFER_READ);
        let layers = vk::ImageSubresourceLayers {
            aspect_mask: vk::ImageAspectFlags::COLOR,
            mip_level: 0,
            base_array_layer: 0,
            layer_count: 1,
        };
        let corner = |resource: &ResourceVk| vk::Offset3D {
            x: resource.image.width as i32,
            y: resource.image.height as i32,
            z: 1,
        };
        let region = vk::ImageBlit {
            src_subresource: layers,
            src_offsets: [vk::Offset3D::default(), corner(from)],
            dst_subresource: layers,
            dst_offsets: [vk::Offset3D::default(), corner(to)],
        };
        transition(barrier(readable, source, read, copy));
        // The output is ready for what NGX writes with, which is compute shaders.
        let writable = vk::MemoryBarrier::default()
            .src_access_mask(vk::AccessFlags::SHADER_WRITE)
            .dst_access_mask(vk::AccessFlags::TRANSFER_WRITE);
        memory_barrier(
            writable,
            vk::PipelineStageFlags::COMPUTE_SHADER,
            vk::PipelineStageFlags::TRANSFER,
        );
        (functions.cmd_blit_image)(
            commands,
            from.image.image,
            source,
            to.image.image,
            vk::ImageLayout::GENERAL,
            1,
            &region,
            vk::Filter::NEAREST,
        );
        // What was written is read as a shader's output would be.
        let written = vk::MemoryBarrier::default()
            .src_access_mask(vk::AccessFlags::TRANSFER_WRITE)
            .dst_access_mask(vk::AccessFlags::SHADER_WRITE | vk::AccessFlags::SHADER_READ);
        memory_barrier(
            written,
            vk::PipelineStageFlags::TRANSFER,
            vk::PipelineStageFlags::ALL_COMMANDS,
        );
        transition(barrier(source, readable, copy, read));
    }
    SUCCESS
}

#[cfg(windows)]
mod dx12 {
    use super::*;
    use std::mem::ManuallyDrop;
    use windows::Win32::Graphics::Direct3D12::*;
    use windows::core::Interface;

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_Parameter_SetD3d12Resource(
        p: *mut Parameter,
        name: *const c_char,
        value: *mut c_void,
    ) {
        unsafe { set(p, name, Value::Pointer(value as usize)) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_Init_with_ProjectID(
        project_id: *const c_char,
        _engine_type: c_int,
        _engine_version: *const c_char,
        _data_path: *const c_void,
        device: *mut c_void,
        _common: *const c_void,
        _sdk_version: c_int,
    ) -> NgxResult {
        assert_eq!(unsafe { CStr::from_ptr(project_id) }.count_bytes(), 36);
        assert!(!device.is_null());
        SUCCESS
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_Shutdown1(_device: *mut c_void) -> NgxResult {
        SUCCESS
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_AllocateParameters(out: *mut *mut Parameter) -> NgxResult {
        unsafe { allocate(out) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_GetCapabilityParameters(
        out: *mut *mut Parameter,
    ) -> NgxResult {
        unsafe { capabilities(out) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_DestroyParameters(p: *mut Parameter) -> NgxResult {
        unsafe { destroy(p) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_CreateFeature(
        commands: *mut c_void,
        feature: c_int,
        _parameters: *mut Parameter,
        handle: *mut *mut Handle,
    ) -> NgxResult {
        assert!(!commands.is_null());
        unsafe { create(feature, handle) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_ReleaseFeature(handle: *mut Handle) -> NgxResult {
        unsafe { release(handle) }
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn NVSDK_NGX_D3D12_EvaluateFeature_C(
        commands: *mut c_void,
        handle: *const Handle,
        parameters: *mut Parameter,
        _progress: *mut c_void,
    ) -> NgxResult {
        // SAFETY: the interfaces are only borrowed; the rest is Direct3D 12, with the states NGX is
        // documented to be given.
        unsafe {
            let (from, to) = note(handle, parameters);
            let (from, to) = (pointer(parameters, from), pointer(parameters, to));
            let list = ID3D12GraphicsCommandList::from_raw_borrowed(&commands).unwrap();
            let from = ID3D12Resource::from_raw_borrowed(&from).unwrap();
            let to = ID3D12Resource::from_raw_borrowed(&to).unwrap();
            let (a, b) = (from.GetDesc(), to.GetDesc());
            if (a.Width, a.Height) != (b.Width, b.Height) {
                // Direct3D has no scaling copies; another size shows in what was noted.
                return SUCCESS;
            }
            let readable = D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE
                | D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
            let barrier = |resource: &ID3D12Resource, before, after| {
                let mut barrier = D3D12_RESOURCE_BARRIER {
                    Type: D3D12_RESOURCE_BARRIER_TYPE_TRANSITION,
                    Flags: D3D12_RESOURCE_BARRIER_FLAG_NONE,
                    Anonymous: D3D12_RESOURCE_BARRIER_0 {
                        Transition: ManuallyDrop::new(D3D12_RESOURCE_TRANSITION_BARRIER {
                            pResource: ManuallyDrop::new(Some(resource.clone())),
                            Subresource: D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,
                            StateBefore: before,
                            StateAfter: after,
                        }),
                    },
                };
                list.ResourceBarrier(std::slice::from_ref(&barrier));
                let mut transition = ManuallyDrop::take(&mut barrier.Anonymous.Transition);
                ManuallyDrop::drop(&mut transition.pResource);
            };
            let written = D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
            barrier(from, readable, D3D12_RESOURCE_STATE_COPY_SOURCE);
            barrier(to, written, D3D12_RESOURCE_STATE_COPY_DEST);
            list.CopyResource(to, from);
            barrier(to, D3D12_RESOURCE_STATE_COPY_DEST, written);
            barrier(from, D3D12_RESOURCE_STATE_COPY_SOURCE, readable);
        }
        SUCCESS
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use bevy::math::{Mat4, UVec2, Vec3};

    use crate::camera::CameraFrame;
    use crate::dlss::{DlssFrameGenerator, DlssUpscaleInputs, DlssUpscaler, Ngx};
    use crate::frame_generation::{GenerateInputs, View};
    use crate::textures::{storage_texture, test_gpu};
    use crate::{DlssSettings, UpscalingQuality};

    struct Gpu {
        ngx: Arc<Ngx>,
        device: wgpu::Device,
        queue: wgpu::Queue,
    }

    /// NGX's stand-in is one for the process, as NGX is: one test at a time.
    static ONE: Mutex<()> = Mutex::new(());

    fn on_every_api(test: impl Fn(&Gpu)) {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let apis = [wgpu::Backends::VULKAN, wgpu::Backends::DX12];
        for backends in &apis[..if cfg!(windows) { 2 } else { 1 }] {
            let Some((adapter, device, queue)) = test_gpu(*backends) else {
                continue;
            };
            let settings = DlssSettings::new("5f0c1e0a-6c3d-4b0e-9a57-3f6f0c1b2d4e");
            let ngx = Ngx::new(&settings, &adapter, &device, &queue, true).unwrap();
            EVALUATIONS.lock().unwrap().clear();
            test(&Gpu { ngx, device, queue });
        }
    }

    impl Gpu {
        fn fill(&self, texture: &wgpu::Texture, color: wgpu::Color) {
            let mut encoder = self.device.create_command_encoder(&Default::default());
            super::super::frame_generation::clear_to(&mut encoder, texture, color);
            self.queue.submit([encoder.finish()]);
        }

        fn color(&self, size: [u32; 2], format: wgpu::TextureFormat) -> wgpu::Texture {
            use wgpu::TextureUsages as U;
            self.device.create_texture(&wgpu::TextureDescriptor {
                label: None,
                size: wgpu::Extent3d {
                    width: size[0],
                    height: size[1],
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: U::RENDER_ATTACHMENT
                    | U::STORAGE_BINDING
                    | U::TEXTURE_BINDING
                    | U::COPY_SRC
                    | U::COPY_DST,
                view_formats: &[],
            })
        }

        fn read(&self, texture: &wgpu::Texture) -> Vec<u8> {
            let texel = texture.format().block_copy_size(None).unwrap();
            let pitch = (texel * texture.width()).next_multiple_of(256);
            let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                label: None,
                size: u64::from(pitch * texture.height()),
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let mut encoder = self.device.create_command_encoder(&Default::default());
            encoder.copy_texture_to_buffer(
                texture.as_image_copy(),
                wgpu::TexelCopyBufferInfo {
                    buffer: &buffer,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(pitch),
                        rows_per_image: None,
                    },
                },
                texture.size(),
            );
            self.queue.submit([encoder.finish()]);
            buffer
                .slice(..)
                .map_async(wgpu::MapMode::Read, |r| r.unwrap());
            self.device
                .poll(wgpu::PollType::wait_indefinitely())
                .unwrap();
            let mapped = buffer.slice(..).get_mapped_range().unwrap();
            mapped
                .chunks(pitch as usize)
                .flat_map(|row| row[..(texel * texture.width()) as usize].iter().copied())
                .collect()
        }
    }

    /// wgpu's core features have no `rg16float` storage: a plain texture does here.
    fn motion(gpu: &Gpu, size: [u32; 2]) -> wgpu::Texture {
        gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: size[0],
                height: size[1],
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rg16Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        })
    }

    #[test]
    fn capabilities_are_read() {
        on_every_api(|gpu| {
            gpu.ngx.super_resolution().unwrap();
            assert_eq!(gpu.ngx.generated_frames().unwrap(), 3);
        });
    }

    #[test]
    fn super_resolution_runs_frame_after_frame() {
        on_every_api(|gpu| {
            let output_size = [128, 64];
            for quality in [UpscalingQuality::NativeAa, UpscalingQuality::Performance] {
                let mut dlss = DlssUpscaler::new(&gpu.ngx, quality, output_size).unwrap();
                let native = quality == UpscalingQuality::NativeAa;
                let render_size = if native { output_size } else { [64, 32] };
                assert_eq!(dlss.render_size(), render_size);
                let inputs = DlssUpscaleInputs {
                    color: gpu.color(render_size, wgpu::TextureFormat::Rgba16Float),
                    depth: storage_texture(
                        &gpu.device,
                        "depth",
                        render_size,
                        wgpu::TextureFormat::R32Float,
                    ),
                    motion_vectors: motion(gpu, render_size),
                    output: gpu.color(output_size, wgpu::TextureFormat::Rgba16Float),
                    motion_vector_scale: [-64.0, -32.0],
                    jitter: [0.25, -0.125],
                    delta_ms: 16.0,
                    reset: false,
                };
                gpu.fill(&inputs.output, wgpu::Color::BLACK);
                for frame in 0..12 {
                    let gray = f64::from(frame) / 12.0;
                    gpu.fill(
                        &inputs.color,
                        wgpu::Color {
                            r: gray,
                            g: 0.5,
                            b: 1.0,
                            a: 1.0,
                        },
                    );
                    gpu.queue.submit([dlss.prepare(&inputs)]);
                    let commands = dlss.evaluate(&inputs).unwrap();
                    assert_eq!(commands.is_none(), dlss.executes());
                    gpu.queue.submit(commands);
                    // Direct3D has no scaling copies, see above.
                    if native || !dlss.executes() {
                        let expected: Vec<u8> = [gray as f32, 0.5, 1.0, 1.0]
                            .iter()
                            .flat_map(|v| half::f16::from_f32(*v).to_le_bytes())
                            .collect();
                        let got = gpu.read(&inputs.output);
                        assert!(got.chunks(8).all(|texel| {
                            // The red channel went through a render target's rounding.
                            texel[2..] == expected[2..]
                                && texel[0].abs_diff(expected[0]) <= 1
                                && texel[1] == expected[1]
                        }));
                    }
                }
                let evaluations = EVALUATIONS.lock().unwrap();
                let (_, last) = evaluations.last().unwrap();
                assert_eq!(last["Jitter.Offset.X"], Value::F32(0.25));
                assert_eq!(last["MV.Scale.X"], Value::F32(-64.0));
                assert_eq!(
                    last["DLSS.Render.Subrect.Dimensions.Width"],
                    Value::U32(render_size[0])
                );
            }
        });
    }

    #[test]
    fn frame_generation_fills_every_output() {
        on_every_api(|gpu| {
            let (render_size, output_size) = ([64, 32], [128, 64]);
            let mut dlss = DlssFrameGenerator::new(&gpu.ngx, render_size, output_size).unwrap();
            let color = gpu.color(output_size, wgpu::TextureFormat::Rgba8Unorm);
            let hudless = gpu.color(output_size, wgpu::TextureFormat::Rgba8Unorm);
            gpu.fill(&hudless, wgpu::Color::WHITE);
            let outputs: Vec<_> = (0..3)
                .map(|_| gpu.color(output_size, wgpu::TextureFormat::Rgba8Unorm))
                .collect();
            let depth = storage_texture(
                &gpu.device,
                "depth",
                render_size,
                wgpu::TextureFormat::R32Float,
            );
            let motion_vectors = motion(gpu, render_size);
            let view = View {
                world_from_view: Mat4::from_translation(Vec3::new(1.0, 2.0, 3.0)),
                clip_from_view: Mat4::IDENTITY,
            };
            for frame in 0..10_u32 {
                EVALUATIONS.lock().unwrap().clear();
                let red = frame * 20;
                gpu.fill(
                    &color,
                    wgpu::Color {
                        r: f64::from(red) / 255.0,
                        g: 1.0,
                        b: 0.0,
                        a: 1.0,
                    },
                );
                dlss.generate(
                    &gpu.queue,
                    &GenerateInputs {
                        color: &color,
                        hudless: (frame % 2 == 0).then_some(&hudless),
                        depth: &depth,
                        motion_vectors: &motion_vectors,
                        outputs: outputs.iter().collect(),
                        render_size: UVec2::from(render_size),
                        output_size: UVec2::from(output_size),
                        jitter: [0.5, 0.0],
                        camera: CameraFrame {
                            near: 0.1,
                            far: 1000.0,
                            fov_y: 0.8,
                            delta_ms: 16.0,
                        },
                        view,
                        previous: view,
                        frame_id: u64::from(frame),
                        reset: frame == 0,
                        internals: false,
                    },
                )
                .unwrap();
                // The first frame too: nothing cleared it away.
                for output in &outputs {
                    let got = gpu.read(output);
                    assert!(got.chunks(4).all(|texel| texel == [red as u8, 255, 0, 255]));
                }
                let evaluations = EVALUATIONS.lock().unwrap();
                let of = |name: &str| -> Vec<Value> {
                    evaluations.iter().map(|(_, values)| values[name]).collect()
                };
                assert_eq!(
                    of("DLSSG.MultiFrameIndex"),
                    [1, 2, 3].map(Value::U32).to_vec()
                );
                assert_eq!(of("DLSSG.MultiFrameCount"), vec![Value::U32(3); 3]);
                assert_eq!(of("DLSSG.CameraPosY"), vec![Value::F32(2.0); 3]);
                assert_eq!(of("DLSSG.Reset"), vec![Value::U32((frame == 0).into()); 3]);
                let hudless_given = of("DLSSG.HUDLess")[0] != Value::Pointer(0);
                assert_eq!(hudless_given, frame % 2 == 0);
            }
        });
    }

    #[test]
    fn features_come_and_go() {
        on_every_api(|gpu| {
            for n in 1..6 {
                let size = [64 * n, 64];
                let upscaler = DlssUpscaler::new(&gpu.ngx, UpscalingQuality::Quality, size);
                let generator = DlssFrameGenerator::new(&gpu.ngx, size, size);
                assert!(upscaler.is_ok() && generator.is_ok());
            }
            assert_eq!(Arc::strong_count(&gpu.ngx), 1);
        });
    }
}
