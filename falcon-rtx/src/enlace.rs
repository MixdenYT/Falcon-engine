//! Enlace en vivo con el juego: con `--enlace`, el visor lee por la entrada estándar una línea de JSON
//! por fotograma (posiciones de los nodos, cámara, materiales, luces y ajustes) y escribe por la
//! salida estándar el teclado y el ratón. Así el juego (Electron, con sus scripts de Rau) manda y el
//! visor dibuja. El protocolo está en README.md, «Enlace con el juego».

use std::{
    collections::HashMap,
    io::{BufRead, Write},
    sync::{mpsc, Mutex},
};

use bevy::{
    camera::CameraMainTextureUsages,
    camera_controller::free_camera::FreeCamera,
    input::{keyboard::KeyboardInput, mouse::{MouseButtonInput, MouseMotion}},
    prelude::*,
    render::render_resource::TextureUsages,
    solari::prelude::{RaytracingMesh3d, SolariLighting},
    window::{CursorGrabMode, CursorOptions, PrimaryWindow},
};
use bevy_framegen::prelude::{Technique, Upscaling, UpscalingQuality};
use serde_json::Value;

use crate::LUX_POR_UNIDAD;

/// Marca las entidades que son nodos de la escena (no las piezas que cuelgan de ellos).
#[derive(Component)]
pub struct NodoFalcon;

/// Si la luz pidió sombras en la escena: sin trazado de rayos se usan sus mapas de sombra.
#[derive(Component)]
pub struct SombraPedida(pub bool);

/// Candelas de three.js por unidad de intensidad: bombilla ×2, foco ×3.
#[derive(Component)]
pub struct FactorLuz(pub f32);

#[derive(Resource, Default)]
pub struct Mapa(pub HashMap<String, Entity>);

/// Lo que puede hacer esta gráfica.
#[derive(Resource, Clone, Copy)]
pub struct Soporte {
    pub rayos: bool,
    pub dlss_rr: bool,
}

/// Lo que pide el juego. Se aplica a la cámara cuando cambia.
#[derive(Resource, Clone, PartialEq)]
pub struct Ajustes {
    pub rt: bool,
    /// "auto" (DLSS si se puede, si no FSR), "dlss", "fsr" o "apagado".
    pub escalado: String,
    /// "nativa", "calidad", "equilibrado", "rendimiento" o "ultra_rendimiento".
    pub calidad: String,
}

impl Default for Ajustes {
    fn default() -> Self {
        Self { rt: true, escalado: "auto".into(), calidad: "calidad".into() }
    }
}

#[derive(Resource)]
struct Entrada(Mutex<mpsc::Receiver<String>>);

pub struct EnlacePlugin {
    pub activo: bool,
}

impl Plugin for EnlacePlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<Ajustes>().add_systems(Update, aplicar_ajustes);
        if !self.activo {
            return;
        }
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for linea in std::io::stdin().lock().lines().map_while(Result::ok) {
                if tx.send(linea).is_err() {
                    return;
                }
            }
            // El juego ha cerrado la tubería: el visor se cierra con él.
            let _ = tx.send("{\"salir\":true}".into());
        });
        app.insert_resource(Entrada(Mutex::new(rx)))
            .add_systems(Update, (recibir.before(aplicar_ajustes), enviar_entrada));
    }
}

fn decir(v: Value) {
    let mut s = std::io::stdout().lock();
    let _ = writeln!(s, "{v}");
    let _ = s.flush();
}

fn f(v: &Value, i: usize) -> f32 {
    v[i].as_f64().unwrap_or(0.0) as f32
}

fn transformacion(v: &Value) -> Transform {
    Transform {
        translation: Vec3::new(f(v, 0), f(v, 1), f(v, 2)),
        rotation: Quat::from_xyzw(f(v, 3), f(v, 4), f(v, 5), f(v, 6)).normalize(),
        scale: Vec3::new(f(v, 7), f(v, 8), f(v, 9)),
    }
}

#[allow(clippy::too_many_arguments)]
fn recibir(
    entrada: Res<Entrada>,
    mapa: Res<Mapa>,
    soporte: Res<Soporte>,
    mut ajustes: ResMut<Ajustes>,
    mut cmd: Commands,
    mut camara: Query<(Entity, &mut Transform, &mut Projection), With<Camera3d>>,
    mut trans: Query<&mut Transform, Without<Camera3d>>,
    hijos: Query<&Children>,
    mallas: Query<&Mesh3d>,
    nodos: Query<(), With<NodoFalcon>>,
    mut luces: Query<(Option<&mut DirectionalLight>, Option<&mut PointLight>, Option<&mut SpotLight>, Option<&FactorLuz>)>,
    mut materiales: ResMut<Assets<StandardMaterial>>,
    mut salir: MessageWriter<AppExit>,
) {
    let lineas: Vec<String> = entrada.0.lock().unwrap().try_iter().collect();
    for linea in lineas {
        let Ok(m) = serde_json::from_str::<Value>(&linea) else { continue };
        if m["salir"].as_bool() == Some(true) {
            salir.write(AppExit::Success);
            return;
        }
        if let Some(c) = m["cam"].as_array().filter(|c| c.len() >= 8) {
            let c = Value::Array(c.clone());
            if let Ok((e, mut t, mut p)) = camara.single_mut() {
                cmd.entity(e).remove::<FreeCamera>();
                t.translation = Vec3::new(f(&c, 0), f(&c, 1), f(&c, 2));
                t.rotation = Quat::from_xyzw(f(&c, 3), f(&c, 4), f(&c, 5), f(&c, 6)).normalize();
                if let Projection::Perspective(pp) = &mut *p {
                    pp.fov = f(&c, 7).to_radians();
                }
            }
        }
        for (id, v) in m["t"].as_object().into_iter().flatten() {
            if let Some(mut t) = mapa.0.get(id).and_then(|e| trans.get_mut(*e).ok()) {
                *t = transformacion(v);
            }
        }
        // Las mallas del nodo y de lo que cuelga de él, como `traverse` en three.js.
        let mallas_de = |e: Entity| std::iter::once(e).chain(hijos.iter_descendants(e)).filter_map(|x| mallas.get(x).ok().map(|m| (x, m.0.clone()))).collect::<Vec<_>>();
        for (id, v) in m["vis"].as_object().into_iter().flatten() {
            if let (Some(&e), Some(si)) = (mapa.0.get(id), v.as_bool()) {
                cmd.entity(e).insert(if si { Visibility::Inherited } else { Visibility::Hidden });
            }
        }
        // «sombras»: si las mallas del nodo entran en el trazado de rayos (proyectan sombra y salen en los
        // reflejos). El juego manda falso también para lo que está oculto.
        {
            for (id, v) in m["sombras"].as_object().into_iter().flatten() {
                let (Some(&e), Some(si)) = (mapa.0.get(id), v.as_bool()) else { continue };
                for (x, malla) in mallas_de(e) {
                    if si && soporte.rayos {
                        cmd.entity(x).insert(RaytracingMesh3d(malla));
                    } else {
                        cmd.entity(x).remove::<RaytracingMesh3d>();
                    }
                }
            }
        }
        // Material del nodo: color, rugosidad, metal y luz propia (emisión), en lineal, como los da three.js.
        for (id, v) in m["mat"].as_object().into_iter().flatten() {
            let Some(&e) = mapa.0.get(id) else { continue };
            let mat = materiales.add(StandardMaterial {
                base_color: Color::linear_rgb(f(v, 0), f(v, 1), f(v, 2)),
                perceptual_roughness: f(v, 3),
                metallic: f(v, 4),
                // Una unidad de radiancia de three.js son LUX_POR_UNIDAD cd/m², la misma escala que las luces.
                emissive: LinearRgba::rgb(f(v, 5), f(v, 6), f(v, 7)) * LUX_POR_UNIDAD,
                ..default()
            });
            let piezas = hijos.get(e).into_iter().flat_map(|h| h.iter()).filter(|h| nodos.get(*h).is_err());
            for x in std::iter::once(e).chain(piezas).filter(|x| mallas.get(*x).is_ok()) {
                cmd.entity(x).insert(MeshMaterial3d(mat.clone()));
            }
        }
        for (id, v) in m["luz"].as_object().into_iter().flatten() {
            let Some(Ok((sol, punto, foco, factor))) = mapa.0.get(id).map(|e| luces.get_mut(*e)) else { continue };
            let (c, i) = (Color::linear_rgb(f(v, 0), f(v, 1), f(v, 2)), f(v, 3));
            let lm = i * factor.map_or(1.0, |x| x.0) * 4.0 * std::f32::consts::PI * LUX_POR_UNIDAD;
            if let Some(mut l) = sol { l.color = c; l.illuminance = i * LUX_POR_UNIDAD; }
            if let Some(mut l) = punto { l.color = c; l.intensity = lm; }
            if let Some(mut l) = foco { l.color = c; l.intensity = lm; }
            // shortcut: la bombilla emisiva que traza Solari conserva el brillo inicial; actualizar su
            // material aquí si los juegos animan la intensidad de bombillas con RTX.
        }
        if let Some(a) = m["aj"].as_object() {
            let mut n = ajustes.clone();
            if let Some(x) = a.get("rt").and_then(Value::as_bool) { n.rt = x; }
            if let Some(x) = a.get("escalado").and_then(Value::as_str) { n.escalado = x.into(); }
            if let Some(x) = a.get("calidad").and_then(Value::as_str) { n.calidad = x.into(); }
            if n != *ajustes { *ajustes = n; }
        }
    }
}

/// Pone en la cámara lo que piden los ajustes: trazado de rayos y reescalado.
fn aplicar_ajustes(
    ajustes: Res<Ajustes>,
    soporte: Option<Res<Soporte>>,
    camara: Query<Entity, With<Camera3d>>,
    mut luces: Query<(&SombraPedida, Option<&mut DirectionalLight>, Option<&mut PointLight>, Option<&mut SpotLight>)>,
    mut cmd: Commands,
    mut hecho: Local<Option<Ajustes>>,
) {
    let (Some(soporte), Ok(cam)) = (soporte, camara.single()) else { return };
    if hecho.as_ref() == Some(&*ajustes) {
        return;
    }
    *hecho = Some(ajustes.clone());
    let rt = ajustes.rt && soporte.rayos;
    let calidad = match ajustes.calidad.as_str() {
        "nativa" => UpscalingQuality::NativeAa,
        "equilibrado" => UpscalingQuality::Balanced,
        "rendimiento" => UpscalingQuality::Performance,
        "ultra_rendimiento" => UpscalingQuality::UltraPerformance,
        _ => UpscalingQuality::Quality,
    };
    let mut e = cmd.entity(cam);
    e.remove::<(SolariLighting, Upscaling)>();
    #[cfg(feature = "dlss")]
    e.remove::<DlssRr>();
    if rt {
        // Solari necesita poder escribir en la textura principal.
        e.insert((SolariLighting::default(), CameraMainTextureUsages::default().with(TextureUsages::STORAGE_BINDING)));
    }
    let mut usa = "ninguno";
    let quiere_dlss = matches!(ajustes.escalado.as_str(), "auto" | "dlss");
    // DLSS Ray Reconstruction quita el ruido de los rayos y reescala; solo va con trazado de rayos.
    #[cfg(feature = "dlss")]
    if rt && quiere_dlss && soporte.dlss_rr {
        use bevy::anti_alias::dlss::DlssPerfQualityMode as M;
        let modo = match calidad {
            UpscalingQuality::NativeAa => M::Dlaa,
            UpscalingQuality::Quality => M::Quality,
            UpscalingQuality::Balanced => M::Balanced,
            UpscalingQuality::Performance => M::Performance,
            UpscalingQuality::UltraPerformance => M::UltraPerformance,
        };
        e.insert(DlssRr { perf_quality_mode: modo, ..default() });
        usa = "dlss_rr";
    }
    if usa == "ninguno" && ajustes.escalado != "apagado" {
        // shortcut: FSR no quita el ruido de Solari como DLSS RR; si se ve granulado, añadir un denoiser.
        let technique = match ajustes.escalado.as_str() {
            "fsr" => Technique::Fsr,
            "dlss" => Technique::Dlss,
            _ => Technique::Auto,
        };
        let _ = quiere_dlss;
        e.insert(Upscaling { technique, quality: calidad, ..default() });
        usa = if technique == Technique::Dlss { "dlss" } else { "fsr" };
    }
    // Sin trazado de rayos, las luces que pidieron sombra usan mapas de sombra.
    for (pedida, sol, punto, foco) in &mut luces {
        let si = !rt && pedida.0;
        if let Some(mut l) = sol { l.shadow_maps_enabled = si; }
        if let Some(mut l) = punto { l.shadow_maps_enabled = si; }
        if let Some(mut l) = foco { l.shadow_maps_enabled = si; }
    }
    info!("Falcon RTX: trazado de rayos {}, reescalado {usa} ({})", if rt { "activo" } else { "apagado" }, ajustes.calidad);
    decir(serde_json::json!({ "estado": { "rt": rt, "escalado": usa, "calidad": ajustes.calidad, "rayos": soporte.rayos, "dlss": soporte.dlss_rr } }));
}

#[cfg(feature = "dlss")]
type DlssRr = bevy::anti_alias::dlss::Dlss<bevy::anti_alias::dlss::DlssRayReconstructionFeature>;

/// Teclado y ratón de la ventana del visor, para el juego. Los nombres de las teclas son los de
/// `KeyboardEvent.code` del navegador (`KeyW`, `Space`, `ShiftLeft`…).
fn enviar_entrada(
    mut teclas: MessageReader<KeyboardInput>,
    mut botones: MessageReader<MouseButtonInput>,
    mut movimiento: MessageReader<MouseMotion>,
    mut cursor: Query<&mut CursorOptions, With<PrimaryWindow>>,
) {
    let Ok(mut cursor) = cursor.single_mut() else { return };
    for t in teclas.read() {
        if t.repeat {
            continue;
        }
        if t.key_code == KeyCode::Escape && t.state.is_pressed() {
            cursor.grab_mode = CursorGrabMode::None;
            cursor.visible = true;
        }
        decir(serde_json::json!({ "k": format!("{:?}", t.key_code), "d": t.state.is_pressed() }));
    }
    for b in botones.read() {
        // Como en el juego: un clic atrapa el ratón para mirar, Esc lo suelta.
        if b.state.is_pressed() && cursor.grab_mode == CursorGrabMode::None {
            cursor.grab_mode = CursorGrabMode::Locked;
            cursor.visible = false;
        }
        let n = match b.button { MouseButton::Left => 0, MouseButton::Middle => 1, MouseButton::Right => 2, _ => 3 };
        decir(serde_json::json!({ "b": n, "d": b.state.is_pressed() }));
    }
    let d: Vec2 = movimiento.read().map(|m| m.delta).sum();
    if d != Vec2::ZERO && cursor.grab_mode != CursorGrabMode::None {
        decir(serde_json::json!({ "m": [d.x, d.y] }));
    }
}
