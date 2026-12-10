//! Texture helpers.

/// The size of the first mip.
pub(crate) fn texture_size(texture: &wgpu::Texture) -> [u32; 2] {
    [texture.width(), texture.height()]
}

/// A texture compute shaders write and everything else reads.
pub(crate) fn storage_texture(
    device: &wgpu::Device,
    label: &str,
    [width, height]: [u32; 2],
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    let mut usage = wgpu::TextureUsages::STORAGE_BINDING
        | wgpu::TextureUsages::TEXTURE_BINDING
        | wgpu::TextureUsages::COPY_SRC
        | wgpu::TextureUsages::COPY_DST;
    if format == wgpu::TextureFormat::R32Uint {
        usage |= wgpu::TextureUsages::STORAGE_ATOMIC;
    }
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage,
        view_formats: &[],
    })
}

/// A device for tests that need no particular features, or `None` on a machine without that API.
#[cfg(all(test, dlss))]
pub(crate) fn test_gpu(
    backends: wgpu::Backends,
) -> Option<(wgpu::Adapter, wgpu::Device, wgpu::Queue)> {
    test_gpu_with(backends, wgpu::Features::empty())
}

/// The same with features; as with the integration tests, `BEVY_FRAMEGEN_REQUIRE_GPU=1` makes a
/// missing device a failure.
#[cfg(test)]
#[cfg_attr(not(any(feature = "fsr", dlss)), allow(dead_code))]
pub(crate) fn test_gpu_with(
    backends: wgpu::Backends,
    features: wgpu::Features,
) -> Option<(wgpu::Adapter, wgpu::Device, wgpu::Queue)> {
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = backends;
    let instance = wgpu::Instance::new(descriptor);
    let gpu = pollster::block_on(async {
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                ..Default::default()
            })
            .await
            .map_err(|error| error.to_string())?;
        let descriptor = wgpu::DeviceDescriptor {
            required_features: features,
            required_limits: if features.is_empty() {
                Default::default()
            } else {
                adapter.limits()
            },
            ..Default::default()
        };
        let (device, queue) = adapter
            .request_device(&descriptor)
            .await
            .map_err(|error| error.to_string())?;
        Ok::<_, String>((adapter, device, queue))
    });
    match gpu {
        Ok(gpu) => Some(gpu),
        Err(why) => {
            assert!(
                std::env::var_os("BEVY_FRAMEGEN_REQUIRE_GPU").is_none(),
                "no {backends:?}: {why}"
            );
            eprintln!("skipped, no {backends:?}: {why}");
            None
        }
    }
}
