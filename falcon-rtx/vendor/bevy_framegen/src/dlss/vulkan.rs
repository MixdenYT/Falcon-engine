//! NGX on Vulkan.

use std::ffi::CStr;
use std::ptr::null_mut;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use ash::vk;
use bevy::log::debug;
use bevy::render::renderer::raw_vulkan_init::RawVulkanInitSettings;
use wgpu::hal::api::Vulkan;
use wgpu::hal::vulkan::CreateDeviceCallbackArgs;

use super::ffi;
use super::ngx::{AppInfo, check, lock_ngx};
use crate::{DlssSettings, FrameGenError};

/// Whether the extensions DLSS needs were enabled.
#[derive(Clone, Default)]
pub(crate) struct VulkanExtensions {
    instance: Arc<AtomicBool>,
    device: Arc<AtomicBool>,
}

impl VulkanExtensions {
    pub fn enabled(&self) -> bool {
        self.instance.load(Ordering::Relaxed) && self.device.load(Ordering::Relaxed)
    }
}

const FEATURES: [i32; 2] = [ffi::FEATURE_SUPER_SAMPLING, ffi::FEATURE_FRAME_GENERATION];

/// Has Bevy enable the extensions DLSS needs, where they are supported.
///
/// DLSS Super Resolution decides whether DLSS is there at all; those of Frame Generation are enabled
/// on top if the system has them.
pub(crate) fn register(
    settings: &DlssSettings,
    vulkan: &mut RawVulkanInitSettings,
) -> Result<VulkanExtensions, FrameGenError> {
    let extensions = VulkanExtensions::default();
    let app = Arc::new(AppInfo::new(settings)?);
    let (instance_app, instance_enabled) = (app.clone(), extensions.instance.clone());
    // SAFETY: only adds extensions the instance supports.
    unsafe {
        vulkan.add_create_instance_callback(move |args, _| {
            let Ok(supported) = args.entry.enumerate_instance_extension_properties(None) else {
                return;
            };
            for feature in FEATURES {
                let Some(required) = instance_extensions(&instance_app, feature) else {
                    continue;
                };
                let complete = required.iter().all(|required| {
                    supported
                        .iter()
                        .any(|s| s.extension_name_as_c_str() == Ok(*required))
                });
                if complete {
                    add(args.extensions, &required);
                    if feature == ffi::FEATURE_SUPER_SAMPLING {
                        instance_enabled.store(true, Ordering::Relaxed);
                    }
                }
            }
        });
    }
    let device_enabled = extensions.device.clone();
    // SAFETY: only adds extensions the adapter supports.
    unsafe {
        vulkan.add_create_device_callback(move |args, adapter, _| {
            device_enabled.store(false, Ordering::Relaxed);
            let instance = adapter.shared_instance().raw_instance();
            let physical_device = adapter.raw_physical_device();
            let vendor = instance
                .get_physical_device_properties(physical_device)
                .vendor_id;
            if !super::is_nvidia(vendor) {
                return;
            }
            for feature in FEATURES {
                let Some(required) =
                    device_extensions(&app, feature, instance.handle(), physical_device)
                else {
                    continue;
                };
                let capabilities = adapter.physical_device_capabilities();
                let complete = required
                    .iter()
                    .all(|required| capabilities.supports_extension(required));
                if complete
                    && enable(args, adapter, &required)
                    && feature == ffi::FEATURE_SUPER_SAMPLING
                {
                    device_enabled.store(true, Ordering::Relaxed);
                }
            }
        });
    }
    Ok(extensions)
}

fn add(extensions: &mut Vec<&'static CStr>, required: &[&'static CStr]) {
    for required in required {
        if !extensions.contains(required) {
            extensions.push(required);
        }
    }
}

/// Enables device extensions, and the feature that comes with the one for buffer addresses: wgpu
/// allocates memory that takes it once the extension is there. `false`, and nothing enabled, if that
/// is impossible.
///
/// # Safety
///
/// The adapter has to support `required`.
unsafe fn enable(
    args: &mut CreateDeviceCallbackArgs,
    adapter: &wgpu::hal::vulkan::Adapter,
    required: &[&'static CStr],
) -> bool {
    use ash::{ext, khr};

    let new = |name| required.contains(&name) && !args.extensions.contains(&name);
    let (khr, ext) = (
        new(khr::buffer_device_address::NAME),
        new(ext::buffer_device_address::NAME),
    );
    // Vulkan allows one of the two.
    let both = |one, other| required.contains(&one) && args.extensions.contains(&other);
    if (khr && ext)
        || both(
            khr::buffer_device_address::NAME,
            ext::buffer_device_address::NAME,
        )
        || both(
            ext::buffer_device_address::NAME,
            khr::buffer_device_address::NAME,
        )
    {
        debug!("two kinds of buffer addresses");
        return false;
    }
    // Leaked: they have to outlive the callback, which is all that is known of when they are read.
    if khr {
        let mut feature = vk::PhysicalDeviceBufferDeviceAddressFeatures::default();
        query(adapter, &mut feature);
        if feature.buffer_device_address == vk::FALSE {
            return false;
        }
        let feature =
            vk::PhysicalDeviceBufferDeviceAddressFeatures::default().buffer_device_address(true);
        *args.create_info = args.create_info.push_next(Box::leak(Box::new(feature)));
    }
    if ext {
        let mut feature = vk::PhysicalDeviceBufferDeviceAddressFeaturesEXT::default();
        query(adapter, &mut feature);
        if feature.buffer_device_address == vk::FALSE {
            return false;
        }
        let feature =
            vk::PhysicalDeviceBufferDeviceAddressFeaturesEXT::default().buffer_device_address(true);
        *args.create_info = args.create_info.push_next(Box::leak(Box::new(feature)));
    }
    add(args.extensions, required);
    true
}

/// Asks the adapter for features; leaves them as they are where it cannot be asked.
fn query<T: vk::ExtendsPhysicalDeviceFeatures2>(
    adapter: &wgpu::hal::vulkan::Adapter,
    features: &mut T,
) {
    let shared = adapter.shared_instance();
    if shared.instance_api_version() < vk::API_VERSION_1_1 {
        return;
    }
    let mut all = vk::PhysicalDeviceFeatures2::default().push_next(features);
    // SAFETY: live handles; the instance has what was made core in 1.1.
    unsafe {
        shared
            .raw_instance()
            .get_physical_device_features2(adapter.raw_physical_device(), &mut all);
    }
}

fn instance_extensions(app: &AppInfo, feature: i32) -> Option<Vec<&'static CStr>> {
    let common = app.common();
    let info = app.discovery(&common, feature);
    let (mut count, mut properties) = (0, null_mut());
    let _ngx = lock_ngx();
    // SAFETY: `info` and what it points to outlive the call.
    let result = unsafe {
        ffi::NVSDK_NGX_VULKAN_GetFeatureInstanceExtensionRequirements(
            &info,
            &mut count,
            &mut properties,
        )
    };
    // SAFETY: what the call filled in.
    unsafe { names(result, count, properties) }
}

fn device_extensions(
    app: &AppInfo,
    feature: i32,
    instance: vk::Instance,
    physical_device: vk::PhysicalDevice,
) -> Option<Vec<&'static CStr>> {
    let common = app.common();
    let info = app.discovery(&common, feature);
    let (mut count, mut properties) = (0, null_mut());
    let _ngx = lock_ngx();
    // SAFETY: live handles; `info` and what it points to outlive the call.
    let result = unsafe {
        ffi::NVSDK_NGX_VULKAN_GetFeatureDeviceExtensionRequirements(
            instance,
            physical_device,
            &info,
            &mut count,
            &mut properties,
        )
    };
    // SAFETY: what the call filled in.
    unsafe { names(result, count, properties) }
}

/// # Safety
///
/// If `result` is a success, `properties` points to `count` extensions.
unsafe fn names(
    result: ffi::NgxResult,
    count: u32,
    properties: *const vk::ExtensionProperties,
) -> Option<Vec<&'static CStr>> {
    if let Err(error) = check("querying extensions", result) {
        debug!("{error}");
        return None;
    }
    if count == 0 || properties.is_null() {
        return Some(Vec::new());
    }
    // SAFETY: see above.
    let properties = unsafe { std::slice::from_raw_parts(properties, count as usize) };
    properties
        .iter()
        .map(|extension| {
            let name = extension.extension_name_as_c_str().ok()?;
            // wgpu keeps it for good, and a table in NVIDIA's driver may not stay that long.
            Some(&*Box::leak(name.to_owned().into_boxed_c_str()))
        })
        .collect()
}

pub(super) fn init(app: &AppInfo, device: &wgpu::Device) -> Result<(), FrameGenError> {
    let common = app.common();
    // SAFETY: the handles are the device's own and only passed on; NGX is shut down before the
    // device goes away (`Ngx` holds it).
    let result = unsafe {
        let Some(device) = device.as_hal::<Vulkan>() else {
            return Err(FrameGenError::DlssUnavailable("not a Vulkan device".into()));
        };
        let shared = device.shared_instance();
        let instance = shared.raw_instance();
        ffi::NVSDK_NGX_VULKAN_Init_with_ProjectID(
            app.project_id(),
            ffi::ENGINE_TYPE_CUSTOM,
            app.engine_version(),
            app.data_path(),
            instance.handle(),
            device.raw_physical_device(),
            device.raw_device().handle(),
            shared.entry().static_fn().get_instance_proc_addr,
            instance.fp_v1_0().get_device_proc_addr,
            &common,
            ffi::VERSION_API,
        )
    };
    check("initialising NGX on Vulkan", result)
}

pub(super) fn shut_down(device: &wgpu::Device) {
    // SAFETY: initialised for this device, and nothing of it is left.
    unsafe {
        if let Some(device) = device.as_hal::<Vulkan>() {
            ffi::NVSDK_NGX_VULKAN_Shutdown1(device.raw_device().handle());
        }
    }
}

/// Records commands of NGX's into a command buffer of their own: NGX leaves state behind (pipelines,
/// descriptor sets) that wgpu would not know of in one it goes on recording into.
pub(super) fn record(
    device: &wgpu::Device,
    what: &'static str,
    f: impl FnOnce(vk::Device, vk::CommandBuffer) -> ffi::NgxResult,
) -> Result<wgpu::CommandBuffer, FrameGenError> {
    let mut encoder =
        device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some(what) });
    // SAFETY: the command buffer is only recorded into, and not touched by wgpu meanwhile.
    let result = unsafe {
        let Some(raw_device) = device
            .as_hal::<Vulkan>()
            .map(|device| device.raw_device().handle())
        else {
            return Err(FrameGenError::DlssUnavailable("not a Vulkan device".into()));
        };
        encoder.as_hal_mut::<Vulkan, _, _>(|encoder| {
            encoder.map(|encoder| f(raw_device, encoder.raw_handle()))
        })
    };
    match result {
        Some(result) => check(what, result).map(|()| encoder.finish()),
        None => Err(FrameGenError::DlssUnavailable("not a Vulkan device".into())),
    }
}

/// Drops `kept` once the GPU is done with `commands`, or with them if they are never submitted.
pub(super) fn keep_until_done(commands: &wgpu::CommandBuffer, kept: impl Send + 'static) {
    commands.on_submitted_work_done(move || drop(kept));
}

/// A texture as NGX wants it described. The view has to live as long as the GPU uses the resource.
pub(super) fn resource(
    adapter: &wgpu::Adapter,
    texture: &wgpu::Texture,
    writable: bool,
) -> (wgpu::TextureView, ffi::ResourceVk) {
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    // One at a time: what `as_hal` returns holds a lock, and wgpu panics on taking it twice.
    // SAFETY: the raw handles are only copied; everything here is on the Vulkan device NGX was
    // initialised for, so that `as_hal` finds it.
    let raw_view = unsafe { view.as_hal::<Vulkan>().map(|view| view.raw_handle()) };
    // SAFETY: as above.
    let raw_image = unsafe {
        texture
            .as_hal::<Vulkan>()
            .map(|texture| texture.raw_handle())
    };
    // SAFETY: as above.
    let format = unsafe {
        adapter
            .as_hal::<Vulkan>()
            .map(|adapter| adapter.texture_format_as_raw(texture.format()))
    };
    let resource = ffi::ResourceVk {
        image: ffi::ImageViewInfo {
            view: raw_view.expect("a Vulkan texture view"),
            image: raw_image.expect("a Vulkan texture"),
            range: vk::ImageSubresourceRange {
                aspect_mask: vk::ImageAspectFlags::COLOR,
                base_mip_level: 0,
                level_count: 1,
                base_array_layer: 0,
                layer_count: 1,
            },
            format: format.expect("a Vulkan adapter"),
            width: texture.width(),
            height: texture.height(),
        },
        kind: 0,
        read_write: writable,
    };
    (view, resource)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::textures::test_gpu;
    use ash::vk::Handle;

    #[test]
    fn commands_of_others_are_recorded_and_submitted() {
        let Some((_, device, queue)) = test_gpu(wgpu::Backends::VULKAN) else {
            return;
        };
        let mut seen = None;
        let commands = record(&device, "test", |device, commands| {
            seen = Some((device.as_raw(), commands.as_raw()));
            ffi::SUCCESS
        })
        .unwrap();
        assert!(seen.is_some_and(|(device, commands)| device != 0 && commands != 0));
        queue.submit([commands]);
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        assert!(record(&device, "test", |_, _| 0xBAD0_0001).is_err());
    }

    #[test]
    fn what_commands_use_lives_until_the_gpu_is_done() {
        let Some((_, device, queue)) = test_gpu(wgpu::Backends::VULKAN) else {
            return;
        };
        let mut recorded = Vec::new();
        // More than any number of frames in flight.
        for _ in 0..20 {
            let commands = record(&device, "test", |_, _| ffi::SUCCESS).unwrap();
            let kept = Arc::new(());
            let weak = Arc::downgrade(&kept);
            keep_until_done(&commands, kept);
            recorded.push((commands, weak));
        }
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        assert!(recorded.iter().all(|(_, kept)| kept.strong_count() == 1));
        // Never submitted.
        let (commands, kept) = recorded.pop().unwrap();
        drop(commands);
        assert_eq!(kept.strong_count(), 0);
        for (commands, kept) in recorded {
            queue.submit([commands]);
            device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
            assert_eq!(kept.strong_count(), 0);
        }
    }

    #[test]
    fn buffer_addresses_come_with_their_feature() {
        use ash::{ext, khr};

        let Some((adapter, ..)) = test_gpu(wgpu::Backends::VULKAN) else {
            return;
        };
        // SAFETY: the adapter stays alive, the device is only created and dropped.
        unsafe {
            let adapter = adapter.as_hal::<Vulkan>().unwrap();
            let name = khr::buffer_device_address::NAME;
            if !adapter
                .physical_device_capabilities()
                .supports_extension(name)
            {
                return;
            }
            let mut counts = Vec::new();
            let counts_ref = &mut counts;
            let open = adapter.open_with_callback(
                wgpu::Features::empty(),
                &wgpu::Limits::default(),
                &wgpu::MemoryHints::default(),
                Some(Box::new(|mut args| {
                    let mut count = |args: &CreateDeviceCallbackArgs| {
                        let mut next = args.create_info.p_next.cast::<vk::BaseInStructure>();
                        let mut features = 0;
                        while !next.is_null() {
                            let wanted =
                                vk::StructureType::PHYSICAL_DEVICE_BUFFER_DEVICE_ADDRESS_FEATURES;
                            features += usize::from((*next).s_type == wanted);
                            next = (*next).p_next;
                        }
                        let extensions = args.extensions.iter().filter(|e| **e == name).count();
                        counts_ref.push((extensions, features));
                    };
                    count(&args);
                    assert!(enable(&mut args, &adapter, &[name]));
                    count(&args);
                    // Once is enough.
                    assert!(enable(&mut args, &adapter, &[name]));
                    // And never both kinds.
                    assert!(!enable(
                        &mut args,
                        &adapter,
                        &[ext::buffer_device_address::NAME]
                    ));
                    count(&args);
                })),
            );
            assert!(open.is_ok());
            assert_eq!(counts, [(0, 0), (1, 1), (1, 1)]);
        }
    }

    #[test]
    fn textures_are_described_as_they_are() {
        let Some((adapter, device, _)) = test_gpu(wgpu::Backends::VULKAN) else {
            return;
        };
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: 64,
                height: 32,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let (_view, resource) = resource(&adapter, &texture, true);
        assert_ne!(resource.image.view, vk::ImageView::null());
        assert_ne!(resource.image.image, vk::Image::null());
        assert_eq!(resource.image.format, vk::Format::R16G16B16A16_SFLOAT);
        assert_eq!((resource.image.width, resource.image.height), (64, 32));
        assert!(resource.read_write && resource.kind == 0);
    }
}
