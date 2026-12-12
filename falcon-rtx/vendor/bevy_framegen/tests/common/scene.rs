//! An app that renders a still scene without a window, for integration and unit tests.
#![allow(dead_code)]

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bevy::app::ScheduleRunnerPlugin;
use bevy::camera::RenderTarget;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::prelude::*;
use bevy::render::RenderPlugin;
use bevy::render::gpu_readback::{Readback, ReadbackComplete};
use bevy::render::render_resource::{TextureFormat, TextureUsages};
use bevy::render::view::Msaa;
use bevy::window::ExitCondition;
use bevy::winit::WinitPlugin;

pub const SIZE: UVec2 = UVec2::new(320, 180);

/// Dropped with the app.
struct One(#[expect(unused)] std::sync::MutexGuard<'static, ()>);

#[derive(Resource, Clone, Default)]
pub struct Picture(pub Arc<Mutex<Vec<u8>>>);

#[derive(Resource)]
pub struct Camera3dEntity(pub Entity);

/// An app rendering a still scene into an image that is read back every frame, with `plugin` before
/// or after Bevy's.
pub fn app(plugin: impl Plugin, before_defaults: bool) -> App {
    app_on(RenderPlugin::default(), plugin, before_defaults)
}

/// The same on a device of one's own choice.
///
/// One at a time: there are Vulkan drivers that do not survive instances being created at once.
pub fn app_on(render: RenderPlugin, plugin: impl Plugin, before_defaults: bool) -> App {
    let defaults = DefaultPlugins
        .build()
        .disable::<WinitPlugin>()
        .set(render)
        .set(WindowPlugin {
            primary_window: None,
            exit_condition: ExitCondition::DontExit,
            ..default()
        });
    static ONE: Mutex<()> = Mutex::new(());
    let one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut app = App::new();
    app.insert_non_send(One(one));
    let defaults = defaults.add(ScheduleRunnerPlugin::run_once());
    if before_defaults {
        app.add_plugins(plugin).add_plugins(defaults);
    } else {
        app.add_plugins(defaults).add_plugins(plugin);
    }
    app.init_resource::<Picture>().add_systems(Startup, setup);
    app.finish();
    app.cleanup();
    app
}

fn setup(
    mut commands: Commands,
    mut images: ResMut<Assets<Image>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    picture: Res<Picture>,
) {
    let mut image = Image::new_target_texture(SIZE.x, SIZE.y, TextureFormat::Rgba8UnormSrgb, None);
    image.texture_descriptor.usage |= TextureUsages::COPY_SRC;
    let image = images.add(image);
    read_back(&mut commands, image.clone(), &picture);
    let camera = commands
        .spawn((
            Camera3d::default(),
            RenderTarget::from(image),
            Msaa::Off,
            Tonemapping::None,
            Transform::from_xyz(0.0, 0.0, 6.0).looking_at(Vec3::ZERO, Vec3::Y),
        ))
        .id();
    commands.insert_resource(Camera3dEntity(camera));
    let cube = meshes.add(Cuboid::from_length(1.0));
    for x in -3_i32..=3 {
        for y in -1_i32..=1 {
            let hue = (x * 50 + y * 90 + 360) as f32 % 360.0;
            let mut material: StandardMaterial = Color::hsl(hue, 0.8, 0.5).into();
            material.unlit = true;
            commands.spawn((
                Mesh3d(cube.clone()),
                MeshMaterial3d(materials.add(material)),
                Transform::from_xyz(x as f32 * 1.4, y as f32 * 1.4, 0.0)
                    .with_rotation(Quat::from_rotation_z(0.4)),
            ));
        }
    }
}

/// Keeps what is in `image` in `picture`.
pub fn read_back(commands: &mut Commands, image: Handle<Image>, picture: &Picture) {
    let picture = picture.0.clone();
    commands
        .spawn(Readback::texture(image))
        .observe(move |readback: On<ReadbackComplete>| {
            *picture.lock().unwrap() = readback.data.clone();
        });
}

pub fn pixels(app: &App) -> Vec<f32> {
    let picture = app.world().resource::<Picture>().0.lock().unwrap().clone();
    picture
        .chunks(4)
        .flat_map(|t| [t[0], t[1], t[2]])
        .map(|v| f32::from(v) / 255.0)
        .collect()
}

/// Runs the app for a number of frames.
pub fn run(app: &mut App, frames: u32) -> Vec<f32> {
    for _ in 0..frames {
        app.update();
        // Bevy quits on errors of the GPU.
        assert_eq!(app.should_exit(), None);
        std::thread::sleep(Duration::from_millis(2));
    }
    pixels(app)
}

/// Runs the app until the picture is as expected: shaders compile and upscalers are built in the
/// background, how long that takes is up to the machine.
pub fn run_until(app: &mut App, what: &str, expected: impl Fn(&[f32]) -> bool) -> Vec<f32> {
    let end = Instant::now() + Duration::from_secs(120);
    loop {
        let picture = run(app, 10);
        if expected(&picture) {
            return picture;
        }
        assert!(Instant::now() < end, "timed out: {what}");
    }
}

/// The scene without anything of this crate, once it is there.
pub fn plain(app: &mut App) -> Vec<f32> {
    run_until(app, "a picture", |picture| picture.iter().any(|v| *v > 0.6));
    // The rest of the scene may have come later.
    run(app, 60)
}

pub fn camera(app: &mut App) -> EntityWorldMut<'_> {
    let camera = app.world().resource::<Camera3dEntity>().0;
    app.world_mut().entity_mut(camera)
}
