//! Choosing DirectX 12 in a build with DLSS.

use bevy::render::settings::{RenderCreation, WgpuSettings};

/// `settings`, for [`RenderPlugin::render_creation`](bevy::render::RenderPlugin), with its
/// `backends` heeded.
///
/// DLSS needs Bevy's `raw_vulkan_init`, and with that Bevy renders with Vulkan wherever there is a
/// Vulkan driver, whatever `backends` (or `WGPU_BACKEND`) says. Where they leave out Vulkan and the
/// platform has DirectX 12, this creates the device itself:
///
/// ```no_run
/// # use bevy::prelude::*;
/// use bevy::render::RenderPlugin;
/// use bevy::render::settings::{Backends, WgpuSettings};
///
/// App::new().add_plugins(DefaultPlugins.set(RenderPlugin {
///     render_creation: bevy_framegen::render_creation(WgpuSettings {
///         backends: Some(Backends::DX12),
///         ..default()
///     }),
///     ..default()
/// }));
/// ```
///
/// If DirectX 12 cannot be set up the error is logged and Bevy is left to its own choice.
pub fn render_creation(settings: WgpuSettings) -> RenderCreation {
    #[cfg(all(dlss, windows))]
    if let Some(backends) = settings.backends
        && backends.contains(wgpu::Backends::DX12)
        && !backends.contains(wgpu::Backends::VULKAN)
    {
        match bevy::tasks::block_on(dx12(&settings)) {
            Ok(creation) => return creation,
            Err(error) => bevy::log::error!("no DirectX 12 device: {error}"),
        }
    }
    settings.into()
}

/// What Bevy does for a device, on DirectX 12.
#[cfg(all(dlss, windows))]
async fn dx12(settings: &WgpuSettings) -> Result<RenderCreation, String> {
    use bevy::render::renderer::raw_vulkan_init::AdditionalVulkanFeatures;
    use bevy::render::renderer::{
        RenderAdapter, RenderAdapterInfo, RenderDevice, RenderInstance, RenderQueue,
    };
    use bevy::render::settings::WgpuSettingsPriority;

    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = wgpu::Backends::DX12;
    // Bevy takes this away in builds that can use DLSS, expecting Vulkan. On DirectX 12 it does more
    // than validate: indirect draws, which is how Bevy draws, get their instances wrong without it.
    descriptor.flags = settings.instance_flags | wgpu::InstanceFlags::VALIDATION_INDIRECT_CALL;
    descriptor.memory_budget_thresholds = settings.instance_memory_budget_thresholds;
    let options = &mut descriptor.backend_options.dx12;
    options.shader_compiler = settings.dx12_shader_compiler.clone();
    options.presentation_system = wgpu::wgt::Dx12SwapchainKind::from_env().unwrap_or_default();
    options.latency_waitable_object =
        wgpu::wgt::Dx12UseFrameLatencyWaitableObject::from_env().unwrap_or_default();
    let instance = wgpu::Instance::new(descriptor);
    let name = std::env::var("WGPU_ADAPTER_NAME")
        .ok()
        .or_else(|| settings.adapter_name.clone())
        .map(|name| name.to_lowercase());
    let named = match name {
        None => None,
        Some(name) => instance
            .enumerate_adapters(wgpu::Backends::DX12)
            .await
            .into_iter()
            .find(|adapter| adapter.get_info().name.to_lowercase().contains(&name)),
    };
    let adapter = match named {
        Some(adapter) => adapter,
        None => instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: settings.power_preference,
                force_fallback_adapter: std::env::var("WGPU_FORCE_FALLBACK_ADAPTER")
                    .map_or(settings.force_fallback_adapter, |v| {
                        !(v.is_empty() || v == "0" || v == "false")
                    }),
                ..Default::default()
            })
            .await
            .map_err(|error| error.to_string())?,
    };
    let info = adapter.get_info();
    let mut features = wgpu::Features::empty();
    let mut limits = settings.limits.clone();
    if matches!(settings.priority, WgpuSettingsPriority::Functionality) {
        features = adapter.features();
        if info.device_type == wgpu::DeviceType::DiscreteGpu {
            // Slow there.
            features.remove(wgpu::Features::MAPPABLE_PRIMARY_BUFFERS);
        }
        limits = adapter.limits();
    }
    if let Some(disabled) = settings.disabled_features {
        features.remove(disabled);
    }
    features |= settings.features;
    if let Some(constrained) = &settings.constrained_limits {
        limits = limits.or_worse_values_from(constrained);
    }
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: settings.device_label.as_deref(),
            required_features: features,
            required_limits: limits,
            // SAFETY: as Bevy does; they are features Bevy uses where they exist.
            experimental_features: unsafe { wgpu::ExperimentalFeatures::enabled() },
            memory_hints: settings.memory_hints.clone(),
            trace: wgpu::Trace::Off,
        })
        .await
        .map_err(|error| error.to_string())?;
    bevy::log::info!("{info:?}");
    Ok(RenderCreation::manual(
        RenderDevice::from(device),
        RenderQueue::new(queue),
        RenderAdapterInfo::new(info),
        RenderAdapter::new(adapter),
        RenderInstance::new(instance),
        AdditionalVulkanFeatures::default(),
    ))
}
