//! A headless device and textures going in and out of it.
#![allow(dead_code)]

use std::sync::OnceLock;

pub struct Gpu {
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    pub info: wgpu::AdapterInfo,
}

/// The device the tests run on, or `None` on a machine that has none with the features FSR needs.
///
/// `BEVY_FRAMEGEN_REQUIRE_GPU=1` (CI) makes that a failure instead of a skip.
/// `WGPU_BACKEND=vulkan|dx12` and `WGPU_ADAPTER_NAME` choose as they do for Bevy.
pub fn gpu() -> Option<&'static Gpu> {
    static GPU: OnceLock<Result<Gpu, String>> = OnceLock::new();
    match GPU.get_or_init(open) {
        Ok(gpu) => Some(gpu),
        Err(why) => {
            assert!(
                std::env::var_os("BEVY_FRAMEGEN_REQUIRE_GPU").is_none(),
                "no GPU to test on: {why}"
            );
            eprintln!("skipped, no GPU to test on: {why}");
            None
        }
    }
}

fn open() -> Result<Gpu, String> {
    let backends = wgpu::Backends::from_env().unwrap_or(wgpu::Backends::PRIMARY);
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = backends;
    descriptor.flags = wgpu::InstanceFlags::from_build_config().with_env();
    let instance = wgpu::Instance::new(descriptor);
    let wanted = std::env::var("WGPU_ADAPTER_NAME").map(|name| name.to_lowercase());
    let adapter = pollster::block_on(async {
        match wanted {
            Ok(wanted) => instance
                .enumerate_adapters(backends)
                .await
                .into_iter()
                .find(|adapter| adapter.get_info().name.to_lowercase().contains(&wanted))
                .ok_or_else(|| format!("no adapter called {wanted}")),
            Err(_) => instance
                .request_adapter(&wgpu::RequestAdapterOptions {
                    power_preference: wgpu::PowerPreference::HighPerformance,
                    ..Default::default()
                })
                .await
                .map_err(|error| error.to_string()),
        }
    })?;
    let info = adapter.get_info();
    let required = bevy_framegen::fsr::required_features();
    let missing = required - adapter.features();
    if !missing.is_empty() {
        return Err(format!("{} lacks {missing:?}", info.name));
    }
    let optional = adapter.features() & wgpu::Features::SHADER_F16;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        label: Some("bevy_framegen tests"),
        required_features: required | optional,
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .map_err(|error| error.to_string())?;
    device.on_uncaptured_error(std::sync::Arc::new(|error| panic!("wgpu: {error}")));
    eprintln!("testing on {} ({})", info.name, info.backend);
    Ok(Gpu {
        device,
        queue,
        info,
    })
}

impl Gpu {
    pub fn texture(&self, [width, height]: [u32; 2], format: wgpu::TextureFormat) -> wgpu::Texture {
        use wgpu::TextureUsages as U;
        self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("test"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: U::TEXTURE_BINDING | U::STORAGE_BINDING | U::COPY_SRC | U::COPY_DST,
            view_formats: &[],
        })
    }

    pub fn write<T: bytemuck::Pod>(&self, texture: &wgpu::Texture, texels: &[T]) {
        let texel = texture.format().block_copy_size(None).unwrap();
        let bytes: &[u8] = bytemuck::cast_slice(texels);
        assert_eq!(
            bytes.len() as u32,
            texel * texture.width() * texture.height()
        );
        self.queue.write_texture(
            texture.as_image_copy(),
            bytes,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(texel * texture.width()),
                rows_per_image: None,
            },
            texture.size(),
        );
    }

    pub fn read(&self, texture: &wgpu::Texture) -> Vec<u8> {
        let row = texture.format().block_copy_size(None).unwrap() * texture.width();
        let pitch = row.next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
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
        let slice = buffer.slice(..);
        slice.map_async(wgpu::MapMode::Read, |result| result.unwrap());
        self.device
            .poll(wgpu::PollType::wait_indefinitely())
            .unwrap();
        let mapped = slice.get_mapped_range().unwrap();
        mapped
            .chunks(pitch as usize)
            .flat_map(|line| line[..row as usize].iter().copied())
            .collect()
    }
}

/// Peak signal-to-noise ratio of two pictures with values from 0 to 1, in dB.
pub fn psnr(a: impl IntoIterator<Item = f32>, b: impl IntoIterator<Item = f32>) -> f32 {
    let (mut sum, mut n) = (0.0f64, 0u64);
    for (a, b) in a.into_iter().zip(b) {
        sum += f64::from(a - b).powi(2);
        n += 1;
    }
    (-10.0 * (sum / n as f64).max(1e-12).log10()) as f32
}

/// A smooth, non-repeating pattern with values from 0 to 1.
pub fn pattern(x: f32, y: f32) -> [f32; 3] {
    let wave = |fx: f32, fy: f32, phase: f32| (x * fx + y * fy + phase).sin();
    let a = wave(0.071, 0.043, 0.3) + wave(-0.031, 0.117, 1.7);
    let b = wave(0.153, -0.061, 2.1) + wave(0.023, 0.029, 0.9);
    let c = wave(0.047, 0.091, 4.2) + wave(0.201, 0.013, 3.3);
    [a + b, b + c, c + a].map(|v| 0.5 + 0.11 * v)
}
