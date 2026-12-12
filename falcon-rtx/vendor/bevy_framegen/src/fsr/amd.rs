//! FSR 4 with AMD's signed libraries (AMD FSR SDK 2.4, Vulkan). Added for Falcon RTX; not part of
//! bevy_framegen 0.1.1.
//!
//! `amd_fidelityfx_loader_vk.dll` and `amd_fidelityfx_upscaler_vk.dll` next to the executable pick
//! the best upscaler for the GPU: FSR 4 on the Radeons that have it (RX 6000 and later), FSR 3.1.6
//! elsewhere. Without them, or on DirectX 12, [`super::FsrUpscaler`] keeps to the WGSL FSR 3.1.

use std::ffi::{CStr, c_char, c_void};
use std::sync::OnceLock;

use ash::vk;
use bevy::log::{info, warn};
use wgpu::hal::api::Vulkan;

use super::upscaler::FsrUpscaleInputs;
use crate::FrameGenError;

// Layouts and values from ffx_api.h, ffx_api_types.h, vk/ffx_api_vk.h and ffx_upscale.h of
// FidelityFX-SDK v2.4.0. Sizes are checked in the tests against the C headers.
const CREATE_UPSCALE: u64 = 0x0001_0000;
const DISPATCH_UPSCALE: u64 = 0x0001_0001;
const CREATE_UPSCALE_VERSION: u64 = 0x0001_000b;
const CREATE_BACKEND_VK: u64 = 0x0100_0003;
const QUERY_PROVIDER_VERSION: u64 = 6;
/// `FFX_UPSCALER_VERSION`, 4.1.2.
const UPSCALER_VERSION: u32 = (4 << 22) | (1 << 12) | 2;

const HIGH_DYNAMIC_RANGE: u32 = 1 << 0;
const DEPTH_INVERTED: u32 = 1 << 3;
const DEPTH_INFINITE: u32 = 1 << 4;
const AUTO_EXPOSURE: u32 = 1 << 5;

const TEXTURE_2D: u32 = 2;
const USAGE_READ_ONLY: u32 = 0;
const USAGE_UAV: u32 = 1 << 1;
const STATE_UNORDERED_ACCESS: u32 = 1 << 1;
const STATE_COMPUTE_READ: u32 = 1 << 2;

#[repr(C)]
struct Header {
    kind: u64,
    next: *mut Header,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Dimensions {
    width: u32,
    height: u32,
}

#[repr(C)]
struct CreateUpscale {
    header: Header,
    flags: u32,
    max_render_size: Dimensions,
    max_upscale_size: Dimensions,
    message: *const c_void,
}

#[repr(C)]
struct CreateUpscaleVersion {
    header: Header,
    version: u32,
}

#[repr(C)]
struct CreateBackendVk {
    header: Header,
    device: vk::Device,
    physical_device: vk::PhysicalDevice,
    get_device_proc_addr: vk::PFN_vkGetDeviceProcAddr,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct ResourceDescription {
    kind: u32,
    format: u32,
    width: u32,
    height: u32,
    depth: u32,
    mip_count: u32,
    flags: u32,
    usage: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Resource {
    resource: *mut c_void,
    description: ResourceDescription,
    state: u32,
}

const NO_RESOURCE: Resource = Resource {
    resource: std::ptr::null_mut(),
    description: ResourceDescription { kind: 0, format: 0, width: 0, height: 0, depth: 0, mip_count: 0, flags: 0, usage: 0 },
    state: 0,
};

#[repr(C)]
struct DispatchUpscale {
    header: Header,
    command_list: *mut c_void,
    color: Resource,
    depth: Resource,
    motion_vectors: Resource,
    exposure: Resource,
    reactive: Resource,
    transparency_and_composition: Resource,
    output: Resource,
    jitter_offset: [f32; 2],
    motion_vector_scale: [f32; 2],
    render_size: Dimensions,
    upscale_size: Dimensions,
    enable_sharpening: bool,
    sharpness: f32,
    frame_time_delta: f32,
    pre_exposure: f32,
    reset: bool,
    camera_near: f32,
    camera_far: f32,
    camera_fov_angle_vertical: f32,
    view_space_to_meters_factor: f32,
    flags: u32,
}

#[repr(C)]
struct QueryProviderVersion {
    header: Header,
    version_id: u64,
    version_name: *const c_char,
}

type Context = *mut c_void;
type CreateContext = unsafe extern "C" fn(*mut Context, *mut Header, *const c_void) -> u32;
type DestroyContext = unsafe extern "C" fn(*mut Context, *const c_void) -> u32;
type Query = unsafe extern "C" fn(*mut Context, *mut Header) -> u32;
type Dispatch = unsafe extern "C" fn(*mut Context, *const Header) -> u32;

struct Api {
    create_context: CreateContext,
    destroy_context: DestroyContext,
    query: Query,
    dispatch: Dispatch,
}

/// The loader, once; `None` where it is not next to the executable.
fn api() -> Option<&'static Api> {
    static API: OnceLock<Option<Api>> = OnceLock::new();
    API.get_or_init(|| {
        if !cfg!(windows) {
            return None; // AMD ships the SDK's libraries for Windows only.
        }
        // SAFETY: AMD's own loader; it is kept loaded for as long as the process runs.
        unsafe {
            let library = libloading::Library::new("amd_fidelityfx_loader_vk.dll").ok()?;
            let library: &'static libloading::Library = Box::leak(Box::new(library));
            Some(Api {
                create_context: *library.get(b"ffxCreateContext\0").ok()?,
                destroy_context: *library.get(b"ffxDestroyContext\0").ok()?,
                query: *library.get(b"ffxQuery\0").ok()?,
                dispatch: *library.get(b"ffxDispatch\0").ok()?,
            })
        }
    })
    .as_ref()
}

/// An upscaling context of AMD's libraries for one pair of resolutions.
pub(super) struct AmdUpscaler {
    api: &'static Api,
    context: Context,
    device: wgpu::Device,
}

// SAFETY: the context is only used behind the `Mutex` of `FsrUpscaler`, one thread at a time, which
// the FSR API allows.
unsafe impl Send for AmdUpscaler {}

impl AmdUpscaler {
    /// `None` when the libraries are not there or the device is not a Vulkan one.
    pub fn new(device: &wgpu::Device, render_size: [u32; 2], output_size: [u32; 2]) -> Option<Self> {
        let api = api()?;
        // SAFETY: the handles are only passed on to the SDK; the context is destroyed (in `Drop`)
        // while `device`, which keeps them alive, is held.
        let mut backend = unsafe {
            let hal = device.as_hal::<Vulkan>()?;
            CreateBackendVk {
                header: Header { kind: CREATE_BACKEND_VK, next: std::ptr::null_mut() },
                device: hal.raw_device().handle(),
                physical_device: hal.raw_physical_device(),
                get_device_proc_addr: hal.shared_instance().raw_instance().fp_v1_0().get_device_proc_addr,
            }
        };
        let mut version = CreateUpscaleVersion {
            header: Header { kind: CREATE_UPSCALE_VERSION, next: (&raw mut backend).cast() },
            version: UPSCALER_VERSION,
        };
        let dims = |[width, height]: [u32; 2]| Dimensions { width, height };
        let mut create = CreateUpscale {
            header: Header { kind: CREATE_UPSCALE, next: (&raw mut version).cast() },
            flags: HIGH_DYNAMIC_RANGE | DEPTH_INVERTED | DEPTH_INFINITE | AUTO_EXPOSURE,
            max_render_size: dims(render_size),
            max_upscale_size: dims(output_size),
            message: std::ptr::null(),
        };
        let mut context: Context = std::ptr::null_mut();
        // SAFETY: every description in the chain lives until the call returns.
        let code = unsafe { (api.create_context)(&mut context, &raw mut create.header, std::ptr::null()) };
        if code != 0 || context.is_null() {
            warn!("AMD FSR SDK: could not create the upscaler (code {code}); using FSR 3.1 in WGSL");
            return None;
        }
        let mut provider = QueryProviderVersion {
            header: Header { kind: QUERY_PROVIDER_VERSION, next: std::ptr::null_mut() },
            version_id: 0,
            version_name: std::ptr::null(),
        };
        // SAFETY: a valid context; the name, if any, is a static string of the SDK's.
        unsafe {
            if (api.query)(&mut context, &raw mut provider.header) == 0 && !provider.version_name.is_null() {
                info!("AMD FSR SDK: upscaling with FSR {}", CStr::from_ptr(provider.version_name).to_string_lossy());
            }
        }
        Some(Self { api, context, device: device.clone() })
    }

    pub fn record(
        &mut self,
        mut encoder: wgpu::CommandEncoder,
        inputs: &FsrUpscaleInputs,
        render_size: [u32; 2],
    ) -> Result<wgpu::CommandEncoder, FrameGenError> {
        // The layouts the states below stand for: shader-read-only for the inputs, general for the
        // output. The SDK leaves them as it found them.
        fn read(texture: &wgpu::Texture) -> wgpu::TextureTransition<&wgpu::Texture> {
            wgpu::TextureTransition { texture, selector: None, state: wgpu::TextureUses::RESOURCE }
        }
        encoder.transition_resources(
            std::iter::empty(),
            [
                read(inputs.color),
                read(inputs.depth),
                read(inputs.motion_vectors),
                wgpu::TextureTransition { texture: inputs.output, selector: None, state: wgpu::TextureUses::STORAGE_READ_WRITE },
            ]
            .into_iter(),
        );
        let resource = |texture: &wgpu::Texture, usage, state| {
            // SAFETY: the handle is only copied; the texture is on the device the context was made for.
            let image = unsafe { texture.as_hal::<Vulkan>().map(|t| t.raw_handle()) };
            image.map(|image| Resource {
                resource: vk::Handle::as_raw(image) as *mut c_void,
                description: ResourceDescription {
                    kind: TEXTURE_2D,
                    format: format(texture.format()),
                    width: texture.width(),
                    height: texture.height(),
                    depth: 1,
                    mip_count: 1,
                    flags: 0,
                    usage,
                },
                state,
            })
        };
        let missing = || FrameGenError::Fsr { what: "upscaling", message: "not a Vulkan texture".into() };
        let input = |texture| resource(texture, USAGE_READ_ONLY, STATE_COMPUTE_READ).ok_or_else(missing);
        let [width, height] = [inputs.output.width(), inputs.output.height()];
        let mut dispatch = DispatchUpscale {
            header: Header { kind: DISPATCH_UPSCALE, next: std::ptr::null_mut() },
            command_list: std::ptr::null_mut(),
            color: input(inputs.color)?,
            depth: input(inputs.depth)?,
            motion_vectors: input(inputs.motion_vectors)?,
            exposure: NO_RESOURCE,
            reactive: NO_RESOURCE,
            transparency_and_composition: NO_RESOURCE,
            output: resource(inputs.output, USAGE_UAV, STATE_UNORDERED_ACCESS).ok_or_else(missing)?,
            jitter_offset: inputs.jitter,
            motion_vector_scale: inputs.motion_vector_scale,
            render_size: Dimensions { width: render_size[0], height: render_size[1] },
            upscale_size: Dimensions { width, height },
            enable_sharpening: inputs.sharpness > 0.0,
            sharpness: inputs.sharpness.clamp(0.0, 1.0),
            frame_time_delta: inputs.delta_ms,
            pre_exposure: 1.0,
            reset: inputs.reset,
            camera_near: inputs.near,
            camera_far: inputs.far,
            camera_fov_angle_vertical: inputs.fov_y,
            view_space_to_meters_factor: 1.0,
            flags: 0,
        };
        let (api, context) = (self.api, &mut self.context);
        // SAFETY: the SDK records into wgpu's open command buffer; wgpu binds its own pipelines and
        // descriptor sets again in every pass, so what the SDK leaves bound does not matter.
        let code = unsafe {
            encoder.as_hal_mut::<Vulkan, _, _>(|hal| {
                hal.map(|hal| {
                    dispatch.command_list = vk::Handle::as_raw(hal.raw_handle()) as *mut c_void;
                    (api.dispatch)(context, &raw const dispatch.header)
                })
            })
        };
        match code {
            Some(0) => Ok(encoder),
            Some(code) => Err(FrameGenError::Fsr { what: "upscaling", message: format!("AMD FSR SDK error {code}") }),
            None => Err(missing()),
        }
    }
}

impl Drop for AmdUpscaler {
    fn drop(&mut self) {
        // The context's own textures may still be in use by the GPU.
        let _ = self.device.poll(wgpu::PollType::wait_indefinitely());
        // SAFETY: created by this loader and destroyed once.
        unsafe { (self.api.destroy_context)(&mut self.context, std::ptr::null()) };
    }
}

/// `FfxApiSurfaceFormat` of the formats bevy_framegen hands over.
fn format(format: wgpu::TextureFormat) -> u32 {
    match format {
        wgpu::TextureFormat::Rgba16Float => 4,
        wgpu::TextureFormat::Rg16Float => 18,
        wgpu::TextureFormat::R32Float => 28,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::mem::{offset_of, size_of};

    /// Values printed by a C program compiled against the SDK's headers (x86_64).
    #[test]
    fn layouts_match_the_sdk_headers() {
        assert_eq!(size_of::<CreateUpscale>(), 48);
        assert_eq!(size_of::<CreateUpscaleVersion>(), 24);
        assert_eq!(size_of::<CreateBackendVk>(), 40);
        assert_eq!(size_of::<Resource>(), 48);
        assert_eq!(size_of::<DispatchUpscale>(), 432);
        assert_eq!(size_of::<QueryProviderVersion>(), 32);
        assert_eq!(offset_of!(DispatchUpscale, output), 312);
        assert_eq!(offset_of!(DispatchUpscale, jitter_offset), 360);
        assert_eq!(offset_of!(DispatchUpscale, enable_sharpening), 392);
        assert_eq!(offset_of!(DispatchUpscale, reset), 408);
        assert_eq!(offset_of!(DispatchUpscale, flags), 428);
        assert_eq!(UPSCALER_VERSION, 16_781_314);
    }
}
