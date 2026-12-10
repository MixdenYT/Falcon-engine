//! NVIDIA NGX, as far as DLSS needs it.
//!
//! Declared by hand from the headers of DLSS SDK 310.9: a few C functions and plain structs, which
//! saves every user of this crate clang and the SDK's headers. Everything feature specific goes
//! through named parameters (`params`).
#![allow(non_snake_case)]

use std::ffi::{c_char, c_int, c_uint, c_ulonglong, c_void};

use ash::vk;

#[cfg(windows)]
pub(super) type WideChar = u16;
#[cfg(not(windows))]
pub(super) type WideChar = i32;

/// An `NVSDK_NGX_Result`.
pub(super) type NgxResult = u32;
pub(super) const SUCCESS: NgxResult = 1;

/// `NVSDK_NGX_VERSION_API_MACRO`.
pub(super) const VERSION_API: c_int = 0x15;

pub(super) const FEATURE_SUPER_SAMPLING: c_int = 1;
pub(super) const FEATURE_FRAME_GENERATION: c_int = 11;

pub(super) const ENGINE_TYPE_CUSTOM: c_int = 0;
pub(super) const IDENTIFIER_PROJECT_ID: c_int = 1;

#[repr(C)]
pub(super) struct Parameter {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct Handle {
    _opaque: [u8; 0],
}

#[repr(C)]
pub(super) struct PathListInfo {
    pub path: *const *const WideChar,
    pub length: c_uint,
}

pub(super) type LogCallback =
    unsafe extern "C" fn(message: *const c_char, level: c_int, component: c_int);

#[repr(C)]
pub(super) struct LoggingInfo {
    pub callback: Option<LogCallback>,
    pub minimum_level: c_int,
    pub disable_other_sinks: bool,
}

#[repr(C)]
pub(super) struct FeatureCommonInfo {
    pub path_list: PathListInfo,
    pub internal: *mut c_void,
    pub logging: LoggingInfo,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct ProjectIdDescription {
    pub project_id: *const c_char,
    pub engine_type: c_int,
    pub engine_version: *const c_char,
}

#[repr(C)]
pub(super) union IdentifierValue {
    pub project: ProjectIdDescription,
    pub application: c_ulonglong,
}

#[repr(C)]
pub(super) struct ApplicationIdentifier {
    pub kind: c_int,
    pub value: IdentifierValue,
}

#[repr(C)]
pub(super) struct FeatureDiscoveryInfo {
    pub sdk_version: c_int,
    pub feature: c_int,
    pub identifier: ApplicationIdentifier,
    pub data_path: *const WideChar,
    pub common: *const FeatureCommonInfo,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct ImageViewInfo {
    pub view: vk::ImageView,
    pub image: vk::Image,
    pub range: vk::ImageSubresourceRange,
    pub format: vk::Format,
    pub width: c_uint,
    pub height: c_uint,
}

/// `NVSDK_NGX_Resource_VK` of an image; the buffer its union also holds is smaller.
#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct ResourceVk {
    pub image: ImageViewInfo,
    /// 0: an image view.
    pub kind: c_int,
    pub read_write: bool,
}

// The layouts of a 64-bit C compiler, as the library was built with.
const _: () = {
    assert!(size_of::<PathListInfo>() == 16);
    assert!(size_of::<LoggingInfo>() == 16);
    assert!(size_of::<FeatureCommonInfo>() == 40);
    assert!(size_of::<ApplicationIdentifier>() == 32);
    assert!(size_of::<FeatureDiscoveryInfo>() == 56);
    assert!(size_of::<ImageViewInfo>() == 48);
    assert!(size_of::<ResourceVk>() == 56);
};

/// `PFN_NVSDK_NGX_DLSS_GetOptimalSettingsCallback`.
pub(super) type OptimalSettingsCallback = unsafe extern "C" fn(*mut Parameter) -> NgxResult;

unsafe extern "C" {
    pub(super) fn NVSDK_NGX_Parameter_SetULL(
        parameters: *mut Parameter,
        name: *const c_char,
        value: c_ulonglong,
    );
    pub(super) fn NVSDK_NGX_Parameter_SetF(
        parameters: *mut Parameter,
        name: *const c_char,
        value: f32,
    );
    pub(super) fn NVSDK_NGX_Parameter_SetUI(
        parameters: *mut Parameter,
        name: *const c_char,
        value: c_uint,
    );
    pub(super) fn NVSDK_NGX_Parameter_SetI(
        parameters: *mut Parameter,
        name: *const c_char,
        value: c_int,
    );
    pub(super) fn NVSDK_NGX_Parameter_SetVoidPointer(
        parameters: *mut Parameter,
        name: *const c_char,
        value: *mut c_void,
    );
    pub(super) fn NVSDK_NGX_Parameter_GetI(
        parameters: *mut Parameter,
        name: *const c_char,
        value: *mut c_int,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_Parameter_GetUI(
        parameters: *mut Parameter,
        name: *const c_char,
        value: *mut c_uint,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_Parameter_GetVoidPointer(
        parameters: *mut Parameter,
        name: *const c_char,
        value: *mut *mut c_void,
    ) -> NgxResult;

    pub(super) fn NVSDK_NGX_VULKAN_GetFeatureInstanceExtensionRequirements(
        info: *const FeatureDiscoveryInfo,
        count: *mut u32,
        extensions: *mut *mut vk::ExtensionProperties,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_GetFeatureDeviceExtensionRequirements(
        instance: vk::Instance,
        physical_device: vk::PhysicalDevice,
        info: *const FeatureDiscoveryInfo,
        count: *mut u32,
        extensions: *mut *mut vk::ExtensionProperties,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_Init_with_ProjectID(
        project_id: *const c_char,
        engine_type: c_int,
        engine_version: *const c_char,
        data_path: *const WideChar,
        instance: vk::Instance,
        physical_device: vk::PhysicalDevice,
        device: vk::Device,
        get_instance_proc_addr: vk::PFN_vkGetInstanceProcAddr,
        get_device_proc_addr: vk::PFN_vkGetDeviceProcAddr,
        common: *const FeatureCommonInfo,
        sdk_version: c_int,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_Shutdown1(device: vk::Device) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_AllocateParameters(parameters: *mut *mut Parameter)
    -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_GetCapabilityParameters(
        parameters: *mut *mut Parameter,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_DestroyParameters(parameters: *mut Parameter) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_CreateFeature1(
        device: vk::Device,
        commands: vk::CommandBuffer,
        feature: c_int,
        parameters: *mut Parameter,
        handle: *mut *mut Handle,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_ReleaseFeature(handle: *mut Handle) -> NgxResult;
    pub(super) fn NVSDK_NGX_VULKAN_EvaluateFeature_C(
        commands: vk::CommandBuffer,
        handle: *const Handle,
        parameters: *const Parameter,
        progress: *mut c_void,
    ) -> NgxResult;
}

#[cfg(windows)]
unsafe extern "C" {
    pub(super) fn NVSDK_NGX_Parameter_SetD3d12Resource(
        parameters: *mut Parameter,
        name: *const c_char,
        value: *mut c_void,
    );
    pub(super) fn NVSDK_NGX_D3D12_Init_with_ProjectID(
        project_id: *const c_char,
        engine_type: c_int,
        engine_version: *const c_char,
        data_path: *const WideChar,
        device: *mut c_void,
        common: *const FeatureCommonInfo,
        sdk_version: c_int,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_Shutdown1(device: *mut c_void) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_AllocateParameters(parameters: *mut *mut Parameter) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_GetCapabilityParameters(
        parameters: *mut *mut Parameter,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_DestroyParameters(parameters: *mut Parameter) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_CreateFeature(
        commands: *mut c_void,
        feature: c_int,
        parameters: *mut Parameter,
        handle: *mut *mut Handle,
    ) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_ReleaseFeature(handle: *mut Handle) -> NgxResult;
    pub(super) fn NVSDK_NGX_D3D12_EvaluateFeature_C(
        commands: *mut c_void,
        handle: *const Handle,
        parameters: *const Parameter,
        progress: *mut c_void,
    ) -> NgxResult;
}
