//! NVIDIA DLSS: Super Resolution and Frame Generation, through NGX.
//!
//! Both work on Vulkan (Linux and Windows) and DirectX 12 (Windows) with one implementation: what
//! they read is passed by name, and only creating, evaluating and releasing differ ([`Ngx`]).
//!
//! NGX is linked statically, but that is only a loader: the networks are in `nvngx_dlss.dll` and
//! `nvngx_dlssg.dll` (`libnvidia-ngx-dlss.so.*` and `libnvidia-ngx-dlssg.so.*` on Linux), which have
//! to be next to the executable or in [`DlssSettings::library_paths`](crate::DlssSettings), and in
//! NVIDIA's driver. Without them, or on a GPU that is not NVIDIA's, DLSS is unavailable and nothing
//! else happens.

#[cfg(windows)]
mod dx12;
mod ffi;
mod frame_generation;
mod libraries;
mod ngx;
mod params;
#[cfg(any(test, dlss_stub))]
mod stub;
mod super_resolution;
mod vulkan;

pub(crate) use frame_generation::DlssFrameGenerator;
pub(crate) use ngx::Ngx;
pub(crate) use super_resolution::{DlssUpscaleInputs, DlssUpscaler};
pub(crate) use vulkan::{VulkanExtensions, register as register_vulkan};

/// Whether a PCI vendor is NVIDIA; everyone is for the stand-in.
fn is_nvidia(vendor: u32) -> bool {
    vendor == 0x10de || cfg!(any(test, dlss_stub))
}
