//! The plugin in an app that renders without a window.
#![cfg(feature = "fsr")]

mod common;
#[path = "common/scene.rs"]
mod scene;

use bevy::camera::visibility::RenderLayers;
use bevy::camera::{Hdr, MainPassResolutionOverride, RenderTarget};
use bevy::core_pipeline::prepass::{DepthPrepass, MotionVectorPrepass};
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::prelude::*;
use bevy::render::camera::{ExtractedCamera, MipBias, TemporalJitter};
use bevy::render::gpu_readback::Readback;
use bevy::render::view::Msaa;
use bevy::render::{Render, RenderApp, RenderSystems};
use bevy_framegen::prelude::*;
use common::{gpu, psnr};
use scene::{Picture, SIZE, app, camera, plain, read_back, run, run_until};
use std::sync::{Arc, Mutex};

/// Keeps the resolution that is rendered at, if it is not the target's.
#[derive(Clone, Default)]
struct Observed(Arc<Mutex<Option<UVec2>>>);

impl Plugin for Observed {
    fn build(&self, app: &mut App) {
        app.add_plugins(FrameGenPlugin::default());
    }

    fn cleanup(&self, app: &mut App) {
        let resolution = self.0.clone();
        app.sub_app_mut(RenderApp).add_systems(
            Render,
            (move |views: Query<Option<&MainPassResolutionOverride>, With<ExtractedCamera>>| {
                *resolution.lock().unwrap() = views.iter().flatten().next().map(|r| r.0);
            })
            .after(RenderSystems::Render)
            .before(RenderSystems::Cleanup),
        );
    }
}

#[test]
fn an_upscaled_camera_shows_the_same_picture() {
    let Some(_) = gpu() else { return };
    // Plain, first; then every step that has to leave the picture as it was.
    let observed = Observed::default();
    let resolution = || *observed.0.lock().unwrap();
    let mut app = app(observed.clone(), true);
    let support = *app.world().resource::<FrameGenSupport>();
    assert!(support.fsr, "the device has what FSR needs");
    assert!(!support.dlss && support.dlss_generated_frames == 0);
    let plain = plain(&mut app);
    assert_eq!(plain.len(), (SIZE.x * SIZE.y * 3) as usize);
    assert_eq!(resolution(), None);

    for quality in [
        UpscalingQuality::NativeAa,
        UpscalingQuality::Quality,
        UpscalingQuality::Performance,
    ] {
        camera(&mut app).insert(Upscaling {
            technique: Technique::Fsr,
            quality,
            ..default()
        });
        // Let the history settle, whatever was built first.
        run(&mut app, 120);
        // Edges differ, they are anti-aliased now; nothing else does.
        let rendered_at = quality.render_size(SIZE);
        let expected = (rendered_at != SIZE).then_some(rendered_at);
        run_until(&mut app, "the same picture, upscaled", |picture| {
            resolution() == expected && !identical(picture, &plain) && same(picture, &plain)
        });
    }

    // `reset` goes back by itself.
    camera(&mut app).get_mut::<Upscaling>().unwrap().reset = true;
    run(&mut app, 5);
    assert!(!camera(&mut app).get::<Upscaling>().unwrap().reset);

    // Without it the camera renders as before.
    camera(&mut app).remove_with_requires::<Upscaling>();
    run_until(&mut app, "the plain picture again", |picture| {
        resolution().is_none() && identical(picture, &plain)
    });
}

/// NVIDIA's library is there, and there is nothing it runs on.
#[cfg(feature = "dlss")]
#[test]
fn dlss_steps_aside() {
    let Some(gpu) = gpu() else { return };
    if gpu.info.vendor == 0x10de {
        return;
    }
    let settings = FrameGenSettings::with_dlss("0d2c8f4a-9e0b-4f39-8a53-6c1b7b1d5e27");
    let mut app = app(FrameGenPlugin::new(settings), true);
    let support = *app.world().resource::<FrameGenSupport>();
    assert!(support.fsr && !support.dlss && support.dlss_generated_frames == 0);
    let plain = plain(&mut app);
    // `Auto` makes do with FSR.
    camera(&mut app).insert(Upscaling::default());
    run(&mut app, 60);
    run_until(&mut app, "upscaling", |picture| {
        !identical(picture, &plain) && same(picture, &plain)
    });
}

#[test]
fn what_cannot_run_changes_nothing() {
    let Some(_) = gpu() else { return };
    // After DefaultPlugins works as well, but for DLSS on Vulkan.
    let mut app = app(FrameGenPlugin::default(), false);
    assert!(app.world().resource::<FrameGenSupport>().fsr);
    let plain = plain(&mut app);
    camera(&mut app).insert((
        // Not there without NVIDIA's GPU, and not compiled in either.
        Upscaling {
            technique: Technique::Dlss,
            ..default()
        },
        // The camera renders to an image: there is no window to present more frames to.
        FrameGeneration::default(),
    ));
    let with = run(&mut app, 300);
    assert!(psnr(with, plain) > 45.0);
    let stats = app.world().resource::<FrameGenerationStats>();
    assert_eq!((stats.rendered(), stats.generated()), (0, 0));
}

/// [`bevy_framegen::render_creation`] has to create what Bevy can draw with.
#[cfg(all(windows, feature = "dlss"))]
#[test]
fn directx_12_shows_the_same_picture() {
    use bevy::render::RenderPlugin;
    use bevy::render::settings::{Backends, WgpuSettings};

    let Some(_) = gpu() else { return };
    let picture_on = |backend| {
        let render = RenderPlugin {
            render_creation: bevy_framegen::render_creation(WgpuSettings {
                backends: Some(backend),
                ..default()
            }),
            ..default()
        };
        plain(&mut scene::app_on(render, FrameGenPlugin::default(), true))
    };
    let difference = psnr(picture_on(Backends::DX12), picture_on(Backends::VULKAN));
    assert!(difference > 30.0, "{difference}");
}

#[test]
fn no_renderer_no_problem() {
    let mut app = App::new();
    app.add_plugins((MinimalPlugins, FrameGenPlugin::default()));
    app.finish();
    app.cleanup();
    app.update();
    assert_eq!(
        *app.world().resource::<FrameGenSupport>(),
        FrameGenSupport::default()
    );
}

fn fsr(quality: UpscalingQuality) -> Upscaling {
    Upscaling {
        technique: Technique::Fsr,
        quality,
        ..default()
    }
}

/// What edges look like aside, the picture is the same: at 320 pixels they are most of it.
fn same(picture: &[f32], as_: &[f32]) -> bool {
    psnr(picture.iter().copied(), as_.iter().copied()) > 24.0
}

fn identical(picture: &[f32], to: &[f32]) -> bool {
    psnr(picture.iter().copied(), to.iter().copied()) > 45.0
}

#[test]
fn a_multisampled_camera_renders_as_before() {
    let Some(_) = gpu() else { return };
    let mut app = app(FrameGenPlugin::default(), true);
    let single = plain(&mut app);
    camera(&mut app).insert(Msaa::Sample4);
    run_until(&mut app, "multisampling", |picture| {
        !identical(picture, &single) && same(picture, &single)
    });
    let plain = run(&mut app, 60);
    // Nothing is drawn while there are new pipelines to compile.
    camera(&mut app).insert(FrameGeneration::default());
    run(&mut app, 60);
    run_until(&mut app, "no frame generation", |picture| {
        identical(picture, &plain)
    });
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    run(&mut app, 120);
    run_until(&mut app, "no upscaling", |picture| {
        identical(picture, &plain)
    });
    // Not for good.
    camera(&mut app).insert(Msaa::Off);
    run(&mut app, 60);
    run_until(&mut app, "upscaling", |picture| {
        !identical(picture, &plain) && same(picture, &plain)
    });
}

#[test]
fn upscaling_survives_another_device() {
    use bevy::render::RenderStartup;
    use bevy::render::error_handler::{RenderErrorHandler, RenderErrorPolicy};
    use bevy::render::renderer::RenderDevice;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

    /// Makes an error when told to. Not by losing the device: parts of Bevy panic then.
    struct Fail(Arc<AtomicBool>);

    static STARTED: AtomicU32 = AtomicU32::new(0);

    impl Plugin for Fail {
        fn build(&self, app: &mut App) {
            app.add_plugins(FrameGenPlugin::default());
        }

        fn cleanup(&self, app: &mut App) {
            let now = self.0.clone();
            let render_app = app.sub_app_mut(RenderApp);
            render_app.add_systems(RenderStartup, || {
                STARTED.fetch_add(1, Ordering::Relaxed);
            });
            render_app.add_systems(
                Render,
                (move |device: Res<RenderDevice>| {
                    if now.swap(false, Ordering::Relaxed) {
                        // There are no buffers for that.
                        device.create_buffer(&wgpu::BufferDescriptor {
                            label: Some("on purpose"),
                            size: 16,
                            usage: wgpu::BufferUsages::empty(),
                            mapped_at_creation: false,
                        });
                    }
                })
                .in_set(RenderSystems::Cleanup),
            );
        }
    }

    let Some(_) = gpu() else { return };
    let fail = Arc::new(AtomicBool::new(false));
    let mut app = app(Fail(fail.clone()), true);
    app.insert_resource(RenderErrorHandler(|_, _, _| {
        RenderErrorPolicy::Recover(default())
    }));
    let plain = plain(&mut app);
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    run(&mut app, 60);
    let upscaled = |picture: &[f32]| !identical(picture, &plain) && same(picture, &plain);
    run_until(&mut app, "upscaling", upscaled);

    // Bevy's panics if the device is lost meanwhile.
    let world = app.world_mut();
    let mut readbacks = world.query_filtered::<Entity, With<Readback>>();
    for entity in readbacks.iter(world).collect::<Vec<_>>() {
        world.despawn(entity);
    }
    run(&mut app, 20);
    fail.store(true, Ordering::Relaxed);
    // Until it was noticed, and there is another.
    let end = std::time::Instant::now() + std::time::Duration::from_secs(60);
    while STARTED.load(Ordering::Relaxed) < 2 {
        run(&mut app, 10);
        assert!(std::time::Instant::now() < end, "no other device");
    }
    let Some(RenderTarget::Image(target)) = camera(&mut app).get::<RenderTarget>().cloned() else {
        unreachable!();
    };
    let picture = app.world().resource::<Picture>().clone();
    read_back(&mut app.world_mut().commands(), target.handle, &picture);
    app.insert_resource(ClearColor(Color::WHITE));
    run(&mut app, 60);
    run_until(&mut app, "another picture", |picture| {
        picture.first() > Some(&0.9)
    });
    app.insert_resource(ClearColor::default());
    run(&mut app, 60);
    run_until(&mut app, "upscaling again", upscaled);
    assert!(app.world().resource::<FrameGenSupport>().fsr);
}

/// Upscales, takes `C` away from the camera: it has to render as if there was no upscaling.
fn without<C: Component>() {
    if gpu().is_none() {
        return;
    }
    let what = std::any::type_name::<C>();
    let mut app = app(FrameGenPlugin::default(), true);
    let plain = plain(&mut app);
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    run(&mut app, 60);
    run_until(&mut app, "upscaling", |picture| {
        !identical(picture, &plain) && same(picture, &plain)
    });
    camera(&mut app).remove::<C>();
    run(&mut app, 30);
    run_until(&mut app, what, |picture| identical(picture, &plain));
    // That was not the last picture there was.
    app.insert_resource(ClearColor(Color::WHITE));
    run_until(&mut app, what, |picture| picture[0] > 0.9);
    // And back.
    app.insert_resource(ClearColor::default());
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    camera(&mut app).insert((
        TemporalJitter::default(),
        Hdr,
        DepthPrepass,
        MotionVectorPrepass,
    ));
    run(&mut app, 60);
    run_until(&mut app, "upscaling again", |picture| {
        !identical(picture, &plain) && same(picture, &plain)
    });
}

#[test]
fn no_hdr_no_upscaling() {
    without::<Hdr>();
}

#[test]
fn no_jitter_no_upscaling() {
    without::<TemporalJitter>();
}

#[test]
fn no_depth_no_upscaling() {
    without::<DepthPrepass>();
}

#[test]
fn no_motion_vectors_no_upscaling() {
    without::<MotionVectorPrepass>();
}

#[test]
fn the_mip_bias_is_optional() {
    let Some(_) = gpu() else { return };
    let mut app = app(FrameGenPlugin::default(), true);
    let plain = plain(&mut app);
    // Nothing upscales, so nothing may be biased.
    camera(&mut app).insert(Upscaling {
        technique: Technique::Dlss,
        ..default()
    });
    assert_eq!(camera(&mut app).get::<MipBias>().unwrap().0, 0.0);
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    run(&mut app, 60);
    camera(&mut app).remove::<MipBias>();
    run(&mut app, 30);
    camera(&mut app).insert(fsr(UpscalingQuality::Quality));
    run(&mut app, 60);
    run_until(&mut app, "upscaling", |picture| {
        !identical(picture, &plain) && same(picture, &plain)
    });
}

#[test]
fn an_overlay_camera_keeps_drawing_over_the_picture() {
    #[derive(Component)]
    struct Overlay;

    let Some(_) = gpu() else { return };
    let mut app = app(FrameGenPlugin::default(), true);
    plain(&mut app);
    // The same main texture as the camera below, as long as everything about it is the same.
    let target = camera(&mut app).get::<RenderTarget>().unwrap().clone();
    camera(&mut app).insert(Hdr);
    let mesh = app
        .world_mut()
        .resource_mut::<Assets<Mesh>>()
        .add(Cuboid::from_length(0.5));
    let material = app
        .world_mut()
        .resource_mut::<Assets<StandardMaterial>>()
        .add(StandardMaterial {
            unlit: true,
            ..Color::WHITE.into()
        });
    app.world_mut().spawn((
        Camera3d::default(),
        Camera {
            order: 1,
            clear_color: ClearColorConfig::None,
            ..default()
        },
        target,
        Hdr,
        Msaa::Off,
        Tonemapping::None,
        RenderLayers::layer(1),
        Transform::from_xyz(0.0, 0.0, 6.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    let overlay = app
        .world_mut()
        .spawn((
            Overlay,
            Mesh3d(mesh),
            MeshMaterial3d(material),
            RenderLayers::layer(1),
            Transform::from_xyz(-3.0, 0.7, 0.0),
        ))
        .id();
    let white = |picture: &[f32]| {
        let white = |texel: &&[f32]| texel.iter().all(|v| *v > 0.95);
        picture.chunks(3).filter(white).count()
    };
    let moved = |app: &mut App| {
        for step in 0..60 {
            let mut overlay = app.world_mut().entity_mut(overlay);
            overlay.get_mut::<Transform>().unwrap().translation.x = -3.0 + step as f32 * 0.1;
            run(app, 1);
        }
        run(app, 60)
    };
    run_until(&mut app, "the overlay", |picture| white(picture) > 100);
    let plain = moved(&mut app);

    camera(&mut app).insert(fsr(UpscalingQuality::Quality));
    run(&mut app, 60);
    run_until(&mut app, "upscaling", |picture| {
        !identical(picture, &plain) && same(picture, &plain)
    });
    let upscaled = moved(&mut app);
    assert!(same(&upscaled, &plain), "the picture below is there");
    let (with, without) = (white(&upscaled), white(&plain));
    assert!(
        with.abs_diff(without) < without / 10,
        "trails: {with} {without}"
    );
}

/// Upscales what `scene` adds to the picture, and compares it with the same at full resolution.
/// The scenes are mostly smooth, so few edges can look different. `least_db` (30) is far below what
/// it measures (lights 45 dB, transmission 40 dB) and far above what it did before it was fixed (11
/// and 14 dB).
fn upscaled_as_plain(least_db: f32, scene: impl Fn(&mut World, Handle<Mesh>)) {
    if gpu().is_none() {
        return;
    }
    let observed = Observed::default();
    let mut app = app(observed.clone(), true);
    let empty = plain(&mut app);
    camera(&mut app).insert(Hdr);
    let wall = app
        .world_mut()
        .resource_mut::<Assets<Mesh>>()
        .add(Rectangle::new(20.0, 12.0));
    scene(app.world_mut(), wall);
    run_until(&mut app, "the scene", |picture| !same(picture, &empty));
    let plain = run(&mut app, 60);
    let difference = |picture: &[f32]| psnr(picture.iter().copied(), plain.iter().copied());
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    run_until(&mut app, "it is upscaled", |_| {
        observed.0.lock().unwrap().is_some()
    });
    let upscaled = run(&mut app, 120);
    let difference = difference(&upscaled);
    assert!(difference > least_db, "{difference} dB");
}

fn material(world: &mut World, material: StandardMaterial) -> MeshMaterial3d<StandardMaterial> {
    MeshMaterial3d(
        world
            .resource_mut::<Assets<StandardMaterial>>()
            .add(material),
    )
}

#[test]
fn lights_stay_where_they_are() {
    upscaled_as_plain(30.0, |world, wall| {
        let white = material(world, Color::WHITE.into());
        world.spawn((Mesh3d(wall), white, Transform::from_xyz(0.0, 0.0, 1.0)));
        // Each reaches no farther than its part of the picture.
        for (x, y, color) in [
            (-2.8, 1.3, Color::srgb(1.0, 0.2, 0.2)),
            (2.8, 1.3, Color::srgb(0.2, 1.0, 0.2)),
            (-2.8, -1.3, Color::srgb(0.2, 0.2, 1.0)),
            (2.8, -1.3, Color::WHITE),
        ] {
            world.spawn((
                PointLight {
                    intensity: 300_000.0,
                    range: 1.6,
                    color,
                    ..default()
                },
                Transform::from_xyz(x, y, 2.0),
            ));
        }
    });
}

#[test]
fn what_is_transmissive_stays_where_it_is() {
    use bevy::pbr::ScreenSpaceTransmission;

    upscaled_as_plain(30.0, |world, wall| {
        let camera = world.resource::<scene::Camera3dEntity>().0;
        world
            .entity_mut(camera)
            .insert(ScreenSpaceTransmission::default());
        let behind = material(
            world,
            StandardMaterial {
                unlit: true,
                ..Color::srgb(0.9, 0.8, 0.2).into()
            },
        );
        world.spawn((
            Mesh3d(wall.clone()),
            behind,
            Transform::from_xyz(0.0, 0.0, 1.0),
        ));
        let glass = material(
            world,
            StandardMaterial {
                base_color: Color::srgb(0.2, 0.9, 0.4),
                specular_transmission: 1.0,
                perceptual_roughness: 0.0,
                reflectance: 0.0,
                ior: 1.0,
                ..default()
            },
        );
        // To the right and below: outside of the corner that is drawn.
        world.spawn((
            Mesh3d(wall),
            glass,
            Transform::from_xyz(2.0, -0.8, 2.0).with_scale(Vec3::new(0.15, 0.15, 1.0)),
        ));
    });
}

/// Ambient occlusion is a small part of the picture, so it is compared alone: the picture with it
/// minus the picture without, at full resolution and upscaled.
#[test]
fn ambient_occlusion_stays_where_it_is() {
    use bevy::pbr::ScreenSpaceAmbientOcclusion;

    if gpu().is_none() {
        return;
    }
    let observed = Observed::default();
    let mut app = app(observed.clone(), true);
    let empty = plain(&mut app);
    camera(&mut app).insert((
        Hdr,
        AmbientLight {
            brightness: 1_000.0,
            ..default()
        },
    ));
    let world = app.world_mut();
    let wall = world
        .resource_mut::<Assets<Mesh>>()
        .add(Rectangle::new(20.0, 12.0));
    let cube = world
        .resource_mut::<Assets<Mesh>>()
        .add(Cuboid::from_length(0.6));
    let white = material(world, Color::WHITE.into());
    world.spawn((
        Mesh3d(wall),
        white.clone(),
        Transform::from_xyz(0.0, 0.0, 1.0),
    ));
    // Dark around their feet; most of them where the drawn corner is not.
    for x in -2..4 {
        for y in -2..3 {
            world.spawn((
                Mesh3d(cube.clone()),
                white.clone(),
                Transform::from_xyz(x as f32 * 0.9, y as f32 * 0.9, 1.3),
            ));
        }
    }
    run_until(&mut app, "the scene", |picture| !same(picture, &empty));
    let occlusion = |app: &mut App| {
        camera(app).remove::<ScreenSpaceAmbientOcclusion>();
        let without = run(app, 60);
        camera(app).insert(ScreenSpaceAmbientOcclusion::default());
        let with = run(app, 60);
        with.iter()
            .zip(&without)
            .map(|(a, b)| b - a)
            .collect::<Vec<_>>()
    };
    let plain = occlusion(&mut app);
    let strength = plain.iter().sum::<f32>() / plain.len() as f32;
    assert!(strength > 0.01, "there is occlusion: {strength}");
    camera(&mut app).insert(fsr(UpscalingQuality::Performance));
    run_until(&mut app, "it is upscaled", |_| {
        observed.0.lock().unwrap().is_some()
    });
    run(&mut app, 60);
    let upscaled = occlusion(&mut app);
    // How much of it is somewhere else, or not there at all.
    let wrong = upscaled
        .iter()
        .zip(&plain)
        .map(|(a, b)| (a - b).abs())
        .sum::<f32>()
        / plain.iter().map(|v| v.abs()).sum::<f32>();
    eprintln!("ambient occlusion: {wrong} wrong, strength {strength}");
    assert!(wrong < 0.5, "{wrong} of the occlusion is wrong");
}
