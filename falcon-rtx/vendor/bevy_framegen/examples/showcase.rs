//! A scene to look at upscaling and frame generation in.
//!
//! ```sh
//! cargo run --release --example showcase
//! ```
//!
//! `U` steps through the upscaling qualities, `F` switches frame generation on and off, `T` steps
//! through the techniques, `M` through the multipliers, `D` through the debug views, `C` cuts to
//! another camera angle, `V` switches v-sync. `--seconds N` quits after N seconds and prints what
//! was presented; `--fps N` caps the rendered frame rate,
//! `--multiplier N` and `--native` (resolution) set what they say. `--no-upscaling`,
//! `--no-framegen`, `--only-generated`, `--internals` and `--no-vsync` start that way, `--exercise`
//! presses the keys by itself.

use std::time::{Duration, Instant};

use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::post_process::bloom::Bloom;
use bevy::prelude::*;
use bevy::render::RenderPlugin;
use bevy::render::settings::RenderCreation;
use bevy::render::view::Msaa;
use bevy::window::PresentMode;
use bevy_framegen::prelude::*;

#[derive(Component)]
struct Spin(f32);

#[derive(Component)]
struct Orbit(f32);

#[derive(Component)]
struct Overlay;

#[derive(Resource)]
struct Options {
    seconds: Option<f32>,
    fps: Option<f32>,
}

fn main() {
    let mut args = std::env::args().skip(1);
    let mut options = Options {
        seconds: None,
        fps: None,
    };
    let mut upscaling = true;
    let mut generation = true;
    let mut multiplier = 2;
    let mut quality = UpscalingQuality::Quality;
    let mut exercise = false;
    let mut debug = FrameGenerationDebug::Off;
    let mut present_mode = PresentMode::AutoVsync;
    while let Some(arg) = args.next() {
        let mut number = || args.next().and_then(|n| n.parse().ok());
        match arg.as_str() {
            "--seconds" => options.seconds = number(),
            "--fps" => options.fps = number(),
            "--multiplier" => multiplier = number().unwrap_or(2.0) as u32,
            "--native" => quality = UpscalingQuality::NativeAa,
            "--no-upscaling" => upscaling = false,
            "--no-framegen" => generation = false,
            "--only-generated" => debug = FrameGenerationDebug::OnlyGenerated,
            "--internals" => debug = FrameGenerationDebug::Internals,
            "--exercise" => exercise = true,
            "--no-vsync" => present_mode = PresentMode::AutoNoVsync,
            other => panic!("unknown option {other}"),
        }
    }
    App::new()
        // Before DefaultPlugins: DLSS takes part in creating the device.
        .add_plugins(FrameGenPlugin::new(FrameGenSettings::with_dlss(
            // An application's own, made up once.
            "0d2c8f4a-9e0b-4f39-8a53-6c1b7b1d5e27",
        )))
        .add_plugins(
            DefaultPlugins
                .set(WindowPlugin {
                    primary_window: Some(Window {
                        title: "bevy_framegen".into(),
                        present_mode,
                        ..default()
                    }),
                    ..default()
                })
                .set(RenderPlugin {
                    render_creation: render_creation(),
                    ..default()
                }),
        )
        .insert_resource(options)
        .insert_resource(Initial {
            upscaling,
            generation,
            debug,
            multiplier,
            quality,
        })
        .add_systems(Startup, setup)
        .add_systems(Update, (animate, keys, overlay))
        .add_systems(Last, (limit, quit))
        .add_systems(
            PreUpdate,
            press_keys
                .after(bevy::input::InputSystems)
                .run_if(move || exercise),
        )
        .run();
}

/// Heeds `WGPU_BACKEND=dx12` with DLSS, too.
#[cfg(feature = "dlss")]
fn render_creation() -> RenderCreation {
    bevy_framegen::render_creation(default())
}

#[cfg(not(feature = "dlss"))]
fn render_creation() -> RenderCreation {
    RenderCreation::default()
}

#[derive(Resource)]
struct Initial {
    upscaling: bool,
    generation: bool,
    debug: FrameGenerationDebug,
    multiplier: u32,
    quality: UpscalingQuality,
}

fn setup(
    mut commands: Commands,
    initial: Res<Initial>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let mut camera = commands.spawn((
        Camera3d::default(),
        Orbit(0.0),
        // Both reconstruct from single-sampled frames.
        Msaa::Off,
        Tonemapping::TonyMcMapface,
        Bloom::NATURAL,
        Transform::from_xyz(0.0, 5.0, 14.0).looking_at(Vec3::new(0.0, 1.5, 0.0), Vec3::Y),
    ));
    if initial.upscaling {
        camera.insert(Upscaling {
            quality: initial.quality,
            ..default()
        });
    }
    if initial.generation {
        camera.insert(FrameGeneration {
            debug: initial.debug,
            multiplier: initial.multiplier,
            ..default()
        });
    }

    commands.spawn((
        DirectionalLight {
            illuminance: 8_000.0,
            shadow_maps_enabled: true,
            ..default()
        },
        Transform::from_xyz(4.0, 9.0, 5.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    commands.spawn((
        Mesh3d(meshes.add(Plane3d::default().mesh().size(60.0, 60.0))),
        MeshMaterial3d(materials.add(Color::srgb(0.25, 0.3, 0.28))),
    ));
    let cube = meshes.add(Cuboid::new(1.2, 1.2, 1.2));
    let torus = meshes.add(Torus::new(0.4, 0.9));
    // Thin, high-contrast geometry is what upscalers find hard.
    let post = meshes.add(Cylinder::new(0.04, 4.0));
    for x in -5_i32..=5 {
        for z in -2_i32..=2 {
            let at = Vec3::new(x as f32 * 2.6, 1.2, z as f32 * 3.2);
            let hue = (x * 30 + z * 70 + 360) as f32 % 360.0;
            let material = materials.add(Color::hsl(hue, 0.7, 0.55));
            let mesh = if (x + z) % 2 == 0 { &cube } else { &torus };
            commands.spawn((
                Spin(0.6 + 0.13 * (x + 2 * z).abs() as f32),
                Mesh3d(mesh.clone()),
                MeshMaterial3d(material),
                Transform::from_translation(at),
            ));
            commands.spawn((
                Mesh3d(post.clone()),
                MeshMaterial3d(materials.add(Color::WHITE)),
                Transform::from_translation(at + Vec3::new(1.3, 0.8, 1.6)),
            ));
        }
    }
    commands.spawn((
        Overlay,
        Text::default(),
        TextFont {
            font_size: FontSize::Px(18.0),
            ..default()
        },
        Node {
            position_type: PositionType::Absolute,
            top: px(12),
            left: px(12),
            ..default()
        },
    ));
}

fn animate(
    time: Res<Time>,
    mut spinning: Query<(&Spin, &mut Transform), Without<Orbit>>,
    mut cameras: Query<(&Orbit, &mut Transform)>,
) {
    for (spin, mut transform) in &mut spinning {
        transform.rotate_y(spin.0 * time.delta_secs());
        transform.rotate_x(0.7 * spin.0 * time.delta_secs());
    }
    for (orbit, mut transform) in &mut cameras {
        let angle = orbit.0 + (time.elapsed_secs() * 0.35).sin() * 0.8;
        *transform = Transform::from_xyz(angle.sin() * 15.0, 5.0, angle.cos() * 15.0)
            .looking_at(Vec3::new(0.0, 1.0, 0.0), Vec3::Y);
    }
}

fn keys(
    input: Res<ButtonInput<KeyCode>>,
    support: Res<FrameGenSupport>,
    mut commands: Commands,
    mut windows: Query<&mut Window>,
    mut cameras: Query<(
        Entity,
        &mut Orbit,
        Option<&mut Upscaling>,
        Option<&mut FrameGeneration>,
    )>,
) {
    let next = |technique| match technique {
        Technique::Auto => Technique::Dlss,
        Technique::Dlss => Technique::Fsr,
        _ => Technique::Auto,
    };
    for (entity, mut orbit, upscaling, generation) in &mut cameras {
        let mut camera = commands.entity(entity);
        let (mut upscaling, mut generation) = (upscaling, generation);
        if input.just_pressed(KeyCode::KeyU) {
            match &mut upscaling {
                None => {
                    camera.insert(Upscaling::default());
                }
                Some(upscaling) => {
                    let all = UpscalingQuality::ALL;
                    let index = all
                        .iter()
                        .position(|q| *q == upscaling.quality)
                        .unwrap_or(0);
                    upscaling.quality = all[(index + 1) % all.len()];
                }
            }
        }
        if input.just_pressed(KeyCode::KeyF) {
            if generation.is_some() {
                camera.remove::<FrameGeneration>();
            } else {
                camera.insert(FrameGeneration::default());
            }
        }
        if input.just_pressed(KeyCode::KeyT) {
            if let Some(upscaling) = &mut upscaling {
                upscaling.technique = next(upscaling.technique);
            }
            if let Some(generation) = &mut generation {
                generation.technique = next(generation.technique);
            }
        }
        if input.just_pressed(KeyCode::KeyC) {
            orbit.0 += 2.1;
            if let Some(upscaling) = &mut upscaling {
                upscaling.reset = true;
            }
            if let Some(generation) = &mut generation {
                generation.reset = true;
            }
        }
        if let Some(generation) = &mut generation {
            if input.just_pressed(KeyCode::KeyM) {
                let max = support.max_multiplier(generation.technique).max(2);
                generation.multiplier = generation.multiplier % max + 1;
            }
            if input.just_pressed(KeyCode::KeyD) {
                generation.debug = match generation.debug {
                    FrameGenerationDebug::Off => FrameGenerationDebug::OnlyGenerated,
                    FrameGenerationDebug::OnlyGenerated => FrameGenerationDebug::Internals,
                    FrameGenerationDebug::Internals => FrameGenerationDebug::Off,
                };
            }
        }
    }
    if input.just_pressed(KeyCode::KeyV) {
        for mut window in &mut windows {
            window.present_mode = match window.present_mode {
                PresentMode::AutoVsync => PresentMode::AutoNoVsync,
                _ => PresentMode::AutoVsync,
            };
        }
    }
}

fn overlay(
    time: Res<Time<Real>>,
    support: Res<FrameGenSupport>,
    stats: Res<FrameGenerationStats>,
    cameras: Query<(Option<&Upscaling>, Option<&FrameGeneration>), With<Camera3d>>,
    mut last: Local<(f32, u64, u64, f32, f32)>,
    mut text: Query<&mut Text, With<Overlay>>,
) {
    let now = time.elapsed_secs();
    if now - last.0 >= 0.5 {
        let (rendered, generated) = (stats.rendered(), stats.generated());
        let span = now - last.0;
        *last = (
            now,
            rendered,
            generated,
            (rendered - last.1) as f32 / span,
            (generated - last.2) as f32 / span,
        );
    }
    let (Ok(mut text), Ok((upscaling, generation))) = (text.single_mut(), cameras.single()) else {
        return;
    };
    let upscaling = match upscaling {
        Some(u) => format!(
            "{:?} -> {:?}, {:?}",
            u.technique,
            support.upscaling(u.technique),
            u.quality
        ),
        None => "off".into(),
    };
    let generation = match generation {
        Some(g) => format!(
            "{:?} -> {:?}, x{}, {:?}\n{:.0} rendered + {:.0} generated frames/s",
            g.technique,
            support.frame_generation(g.technique),
            g.multiplier,
            g.debug,
            last.3,
            last.4
        ),
        None => "off".into(),
    };
    text.0 = format!("[U] upscaling: {upscaling}\n[F] frame generation: {generation}");
}

fn limit(options: Res<Options>, mut last: Local<Option<Instant>>) {
    let Some(fps) = options.fps else { return };
    let span = Duration::from_secs_f32(1.0 / fps);
    if let Some(last) = *last {
        std::thread::sleep(span.saturating_sub(last.elapsed()));
    }
    *last = Some(Instant::now());
}

/// Presses everything there is to press and resizes the window, for a test without a person.
fn press_keys(
    mut frame: Local<u32>,
    mut input: ResMut<ButtonInput<KeyCode>>,
    mut windows: Query<&mut Window>,
) {
    *frame += 1;
    let keys = [
        KeyCode::KeyU,
        KeyCode::KeyF,
        KeyCode::KeyC,
        KeyCode::KeyF,
        KeyCode::KeyV,
        KeyCode::KeyT,
        KeyCode::KeyM,
        KeyCode::KeyD,
        KeyCode::KeyT,
    ];
    if frame.is_multiple_of(25) {
        let key = keys[(*frame / 25) as usize % keys.len()];
        info!("pressing {key:?}");
        input.press(key);
    } else if *frame % 25 == 1 {
        input.reset_all();
    }
    if frame.is_multiple_of(90) {
        for mut window in &mut windows {
            let wide = if (*frame / 90).is_multiple_of(2) {
                1280.0
            } else {
                900.0
            };
            window.resolution.set(wide, 640.0);
        }
    }
}

fn quit(
    options: Res<Options>,
    time: Res<Time<Real>>,
    stats: Res<FrameGenerationStats>,
    mut frames: Local<u64>,
    mut exit: MessageWriter<AppExit>,
) {
    *frames += 1;
    if options.seconds.is_some_and(|s| time.elapsed_secs() >= s) {
        println!(
            "{} frames updated, {} rendered and {} generated frames presented in {:.1} s",
            *frames,
            stats.rendered(),
            stats.generated(),
            time.elapsed_secs()
        );
        exit.write(AppExit::Success);
    }
}
