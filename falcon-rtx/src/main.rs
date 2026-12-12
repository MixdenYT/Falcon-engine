//! Falcon RTX: dibuja una escena 3D de Falcon Engine (.fscn) con trazado de rayos por hardware
//! (Bevy Solari) y DLSS Ray Reconstruction en gráficas NVIDIA RTX.
//! Sin DLSS reescala con FSR: FSR 4 en las Radeon que lo tienen (con las DLL del FSR SDK de AMD)
//! y FSR 3.1 en cualquier otra gráfica.
//! Sin trazado de rayos por hardware dibuja la misma escena con PBR y mapas de sombra.
//!
//! Uso: falcon-rtx <carpeta del proyecto> [escena.fscn]
//! Cámara: clic izquierdo para mirar, WASD para moverse, Mayús para correr.

// Sin ventana de consola al abrirlo desde el editor; los mensajes siguen llegando por stdout y stderr.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod enlace;

use std::{collections::HashMap, f32::consts::PI, path::Path};

use bevy::{
    asset::RenderAssetUsages,
    camera::Exposure,
    camera_controller::free_camera::{FreeCamera, FreeCameraPlugin},
    gltf::GltfAssetLabel,
    image::Image,
    light::{GeneratedEnvironmentMapLight, Skybox},
    pbr::{DistanceFog, FogFalloff},
    prelude::*,
    render::{
        render_resource::{
            Extent3d, TextureDimension, TextureFormat, TextureViewDescriptor,
            TextureViewDimension,
        },
        renderer::RenderDevice,
    },
    solari::prelude::{RaytracingMesh3d, SolariPlugins},
    world_serialization::{WorldAssetRoot, WorldInstanceReady},
};
use bevy_framegen::prelude::FrameGenPlugin;
use enlace::{EnlacePlugin, FactorLuz, Mapa, NodoFalcon, SombraPedida, Soporte};
use serde::Deserialize;
use serde_json::Value;

/// Lux del sol por cada unidad de «intensidad» de Falcon. Junto con EV100 13 deja el sol con el
/// mismo brillo que en three.js (exposición 1); las demás luces se escalan igual.
pub(crate) const LUX_POR_UNIDAD: f32 = 15_000.0;
const EV100: f32 = 13.0;
const RADIO_BOMBILLA: f32 = 0.08;

#[derive(Deserialize, Clone, Default)]
#[serde(default)]
pub struct Nodo {
    pub id: String,
    pub tipo: String,
    pub nombre: String,
    pub props: Value,
    pub hijos: Vec<Nodo>,
    pub visible: Option<bool>,
    pub eliminado: Option<bool>,
}

#[derive(Resource)]
pub struct Escena {
    pub nombre: String,
    pub raiz: Nodo,
}

fn main() {
    // Opciones: --enlace (el juego manda por la entrada estándar) y --captura=archivo.png (guarda una
    // imagen a los pocos segundos y sale; para pruebas).
    let (opciones, args): (Vec<String>, Vec<String>) = std::env::args().partition(|a| a.starts_with("--"));
    let enlace = opciones.iter().any(|o| o == "--enlace");
    let captura = opciones.iter().find_map(|o| o.strip_prefix("--captura=").map(String::from));
    let Some(carpeta) = args.get(1) else {
        eprintln!("Uso: falcon-rtx <carpeta del proyecto> [escena.fscn] [--enlace] [--captura=archivo.png]");
        std::process::exit(2);
    };
    let escena = cargar(Path::new(carpeta), args.get(2).map(String::as_str)).unwrap_or_else(|e| {
        eprintln!("Falcon RTX: {e}");
        std::process::exit(1);
    });

    let mut app = App::new();
    #[cfg(feature = "dlss")]
    app.insert_resource(bevy::anti_alias::dlss::DlssProjectId(bevy::asset::uuid::uuid!(
        "ba831c75-c966-4367-8838-03aa62c0c883"
    )));
    let plugins = DefaultPlugins
        .set(AssetPlugin { file_path: carpeta.clone(), ..default() })
        .set(WindowPlugin {
            primary_window: Some(Window { title: format!("{} · Falcon RTX", escena.nombre), ..default() }),
            ..default()
        });
    // DLSS y FSR 4 solo funcionan con Vulkan; sin esto, en Windows wgpu puede elegir DirectX 12.
    let plugins = {
        use bevy::render::{settings::{Backends, WgpuSettings}, RenderPlugin};
        let backends = Some(Backends::from_env().unwrap_or(Backends::VULKAN));
        plugins.set(RenderPlugin { render_creation: WgpuSettings { backends, ..default() }.into(), ..default() })
    };
    // Antes que DefaultPlugins, como pide bevy_framegen.
    app.add_plugins(FrameGenPlugin::default());
    app.add_plugins((
        plugins,
        SolariPlugins,
        FreeCameraPlugin,
        EnlacePlugin { activo: enlace },
    ))
    .insert_resource(escena)
    .add_systems(Startup, montar);
    if let Some(archivo) = captura {
        app.insert_resource(Captura(archivo)).add_systems(Update, capturar);
    }
    app.run();
}

#[derive(Resource)]
struct Captura(String);

/// A los 6 segundos guarda la ventana en un PNG y a los 8 sale.
fn capturar(tiempo: Res<Time>, captura: Res<Captura>, mut cmd: Commands, mut hecha: Local<bool>, mut salir: MessageWriter<AppExit>) {
    use bevy::render::view::screenshot::{save_to_disk, Screenshot};
    if tiempo.elapsed_secs() > 6.0 && !*hecha {
        *hecha = true;
        cmd.spawn(Screenshot::primary_window()).observe(save_to_disk(captura.0.clone()));
    }
    if tiempo.elapsed_secs() > 8.0 {
        salir.write(AppExit::Success);
    }
}

/// Lee la escena pedida o, si no se pide ninguna, la escena principal del proyecto.
pub fn cargar(carpeta: &Path, escena: Option<&str>) -> Result<Escena, String> {
    let ruta = match escena {
        Some(e) => e.to_string(),
        None => {
            let archivo = ["proyecto.falcon", "proyecto.talon"]
                .iter()
                .map(|f| carpeta.join(f))
                .find(|f| f.exists())
                .ok_or_else(|| format!("No hay proyecto.falcon en {}", carpeta.display()))?;
            let datos: Value = leer_json(&archivo)?;
            datos["escena_principal"].as_str().filter(|s| !s.is_empty()).ok_or("El proyecto no tiene escena principal")?.to_string()
        }
    };
    let ruta = if Path::new(&ruta).is_absolute() { ruta.into() } else { carpeta.join(&ruta) };
    leer_escena(&leer_json(&ruta)?, &ruta.file_stem().unwrap_or_default().to_string_lossy())
}

fn leer_json(ruta: &Path) -> Result<Value, String> {
    let texto = std::fs::read_to_string(ruta).map_err(|e| format!("No se puede leer {}: {e}", ruta.display()))?;
    serde_json::from_str(&texto).map_err(|e| format!("{} no es JSON válido: {e}", ruta.display()))
}

pub fn leer_escena(datos: &Value, nombre: &str) -> Result<Escena, String> {
    if datos["tipo"].as_str() != Some("3D") {
        return Err("Falcon RTX solo dibuja escenas 3D.".into());
    }
    let raiz = Nodo::deserialize(&datos["raiz"]).map_err(|e| format!("Escena mal formada: {e}"))?;
    Ok(Escena { nombre: nombre.to_string(), raiz })
}

/// Posición, rotación (grados, orden YXZ como en three.js) y escala de un nodo.
pub fn transformacion(p: &Value) -> Transform {
    let v = |k: &str, d: f32| -> Vec3 {
        let a = |i: usize| p[k][i].as_f64().map_or(d, |x| x as f32);
        Vec3::new(a(0), a(1), a(2))
    };
    let r = v("rotacion", 0.0) * (PI / 180.0);
    Transform {
        translation: v("posicion", 0.0),
        rotation: Quat::from_euler(EulerRot::YXZ, r.y, r.x, r.z),
        scale: v("escala", 1.0),
    }
}

fn num(p: &Value, k: &str, d: f32) -> f32 {
    p[k].as_f64().map_or(d, |x| x as f32)
}

fn color(p: &Value, k: &str, d: &str) -> Color {
    let s = p[k].as_str().unwrap_or(d);
    Srgba::hex(s).or_else(|_| Srgba::hex(d)).unwrap().into()
}

/// El primer nodo Entorno de la escena (cielo, horizonte, luz ambiental y niebla).
pub fn buscar_entorno(n: &Nodo) -> Option<&Nodo> {
    if n.eliminado == Some(true) {
        return None;
    }
    if n.tipo == "Entorno" {
        return Some(n);
    }
    n.hijos.iter().find_map(buscar_entorno)
}

struct Montaje<'a, 'w, 's> {
    cmd: Commands<'w, 's>,
    mallas: &'a mut Assets<Mesh>,
    materiales: &'a mut Assets<StandardMaterial>,
    assets: &'a AssetServer,
    rtx: bool,
    cache_mallas: HashMap<String, Handle<Mesh>>,
    cache_mat: HashMap<String, Handle<StandardMaterial>>,
    camara: Option<(Transform, f32)>,
    mapa: HashMap<String, Entity>,
}

fn montar(
    cmd: Commands,
    escena: Res<Escena>,
    mut mallas: ResMut<Assets<Mesh>>,
    mut materiales: ResMut<Assets<StandardMaterial>>,
    mut imagenes: ResMut<Assets<Image>>,
    assets: Res<AssetServer>,
    device: Option<Res<RenderDevice>>,
    #[cfg(feature = "dlss")] rr: Option<Res<bevy::anti_alias::dlss::DlssRayReconstructionSupported>>,
) {
    let rtx = device.is_some_and(|d| d.features().contains(SolariPlugins::required_wgpu_features()));
    info!("Falcon RTX: trazado de rayos por hardware {}", if rtx { "activo" } else { "no disponible, se usa PBR" });

    let mut m = Montaje {
        cmd,
        mallas: &mut mallas,
        materiales: &mut materiales,
        assets: &assets,
        rtx,
        cache_mallas: HashMap::new(),
        cache_mat: HashMap::new(),
        camara: None,
        mapa: HashMap::new(),
    };
    m.nodo(&escena.raiz, None, Transform::IDENTITY);

    // Cielo: el mismo degradado que el fondo del editor, que además ilumina la escena.
    let vacio = Value::Null;
    let ent = buscar_entorno(&escena.raiz).map_or(&vacio, |n| &n.props);
    let (cielo, horizonte) = (color(ent, "cielo", "#0B1410"), color(ent, "horizonte", "#1A2620"));
    let cubo = imagenes.add(cubo_degradado(cielo, horizonte));
    // three.js: luz hemisférica de intensidad ambiente·2,2; aquí en cd/m² con la misma escala que el sol.
    // Un cielo uniforme de radiancia L da una irradiancia πL, por eso se divide entre π.
    let brillo = num(ent, "ambiente", 0.35) * 2.2 * LUX_POR_UNIDAD / PI;

    let (trans, fov) = m.camara.unwrap_or((Transform::from_xyz(0.0, 4.0, 10.0).looking_at(Vec3::ZERO, Vec3::Y), 70.0));
    let mut cam = m.cmd.spawn((
        Camera3d::default(),
        Projection::Perspective(PerspectiveProjection { fov: fov.to_radians(), ..default() }),
        trans,
        Exposure { ev100: EV100 },
        FreeCamera { walk_speed: 4.0, run_speed: 12.0, ..default() },
        Skybox { image: Some(cubo.clone()), brightness: brillo, ..default() },
        GeneratedEnvironmentMapLight { environment_map: cubo, intensity: brillo, ..default() },
    ));
    if ent["niebla"].as_bool() == Some(true) {
        cam.insert(DistanceFog {
            color: horizonte,
            falloff: FogFalloff::ExponentialSquared { density: num(ent, "densidad", 0.04) },
            ..default()
        });
    }
    // Solari y los reescaladores necesitan Msaa::Off. Qué se usa (trazado de rayos, DLSS, FSR) lo decide
    // enlace::aplicar_ajustes, también cuando el juego lo cambia en marcha.
    cam.insert(Msaa::Off);
    #[cfg(feature = "dlss")]
    let dlss_rr = rr.is_some();
    #[cfg(not(feature = "dlss"))]
    let dlss_rr = false;
    m.cmd.insert_resource(Soporte { rayos: rtx, dlss_rr });
    m.cmd.insert_resource(Mapa(std::mem::take(&mut m.mapa)));
}

impl Montaje<'_, '_, '_> {
    fn nodo(&mut self, n: &Nodo, padre: Option<Entity>, global_padre: Transform) {
        if n.eliminado == Some(true) || n.visible == Some(false) {
            return;
        }
        let p = &n.props;
        let local = transformacion(p);
        let global = global_padre * local;
        let id = self.cmd.spawn((local, Visibility::default(), Name::new(n.nombre.clone()), NodoFalcon)).id();
        if !n.id.is_empty() {
            self.mapa.insert(n.id.clone(), id);
        }
        if let Some(padre) = padre {
            self.cmd.entity(id).insert(ChildOf(padre));
        }
        match n.tipo.as_str() {
            "Malla3D" => self.malla(id, p),
            "Luz3D" => self.luz(id, p),
            "Personaje3D" => {
                // shortcut: siempre la cápsula, sin el modelo riggeado; usar el .glb cuando haya animación en el visor.
                let alt = num(p, "altura", 1.8);
                let forma = self.primitiva(&format!("personaje{alt}"), || Capsule3d::new(0.38, (alt - 0.76).max(0.1)).into());
                let mat = self.material(color(p, "color", "#3DDC84"), 0.55, 0.0);
                self.pieza(id, forma, mat, Transform::from_xyz(0.0, alt / 2.0, 0.0));
            }
            "Camara3D" if self.camara.is_none() && p["actual"].as_bool() == Some(true) => {
                self.camara = Some((global, num(p, "fov", 70.0)));
            }
            _ => {}
        }
        for h in &n.hijos {
            self.nodo(h, Some(id), global);
        }
    }

    fn malla(&mut self, id: Entity, p: &Value) {
        if p["modo"].as_str() == Some("hueco") {
            return; // shortcut: los huecos (CSG) no recortan aún; portar huecos.js cuando una escena los necesite.
        }
        let r = p["malla"].as_str().unwrap_or("cubo");
        if r.ends_with(".glb") || r.ends_with(".gltf") {
            let mut e = self.cmd.entity(id);
            e.insert(WorldAssetRoot(self.assets.load(GltfAssetLabel::Scene(0).from_asset(r.to_string()))));
            if self.rtx {
                e.observe(preparar_gltf);
            }
            return;
        }
        // shortcut: .malla y archivos .mat todavía no se leen; se dibujan como cubo con el color del nodo.
        let mat = self.material(color(p, "color", "#8A8F8C"), num(p, "rugosidad", 0.7), num(p, "metalico", 0.0));
        if r == "escalera" {
            // Cinco peldaños, como geometriaPrimitiva('escalera') en escena3d.js.
            for i in 0..5 {
                let alto = (i + 1) as f32 / 5.0;
                let forma = self.primitiva(&format!("peldaño{i}"), || Cuboid::new(1.0, alto, 0.2).into());
                self.pieza(id, forma, mat.clone(), Transform::from_xyz(0.0, alto / 2.0 - 0.5, -0.5 + (i as f32 + 0.5) / 5.0));
            }
            return;
        }
        let forma = self.primitiva(r, || match r {
            "esfera" => Sphere::new(0.5).into(),
            "cilindro" => Cylinder::new(0.5, 1.0).into(),
            "plano" | "terreno" => Plane3d::default().mesh().size(1.0, 1.0).into(), // shortcut: terreno sin su ondulado (±6 cm)
            "capsula" => Capsule3d::new(0.32, 0.36).into(),
            "cono" => Cone { radius: 0.5, height: 1.0 }.into(),
            _ => Cuboid::new(1.0, 1.0, 1.0).into(),
        });
        self.cmd.entity(id).insert((Mesh3d(forma.clone()), MeshMaterial3d(mat)));
        if self.rtx {
            self.cmd.entity(id).insert(RaytracingMesh3d(forma));
        }
    }

    fn luz(&mut self, id: Entity, p: &Value) {
        let c = color(p, "color", "#FFFFFF");
        let i = num(p, "intensidad", 2.0);
        // Con trazado de rayos las sombras salen de los rayos; sin él, de mapas de sombra.
        let pedida = p["sombras"].as_bool() == Some(true);
        let sombras = !self.rtx && pedida;
        let factor = match p["tipo_luz"].as_str() { Some("puntual") => 2.0, Some("foco") => 3.0, _ => 1.0 };
        self.cmd.entity(id).insert((SombraPedida(pedida), FactorLuz(factor)));
        let alcance = Some(num(p, "alcance", 0.0)).filter(|a| *a > 0.0).unwrap_or(50.0);
        // three.js usa candelas (puntual ×2, foco ×3); Bevy, lúmenes = cd·4π.
        let lm = |cd: f32| cd * 4.0 * PI * LUX_POR_UNIDAD;
        let lumenes = match p["tipo_luz"].as_str() {
            Some("puntual") => {
                self.cmd.entity(id).insert(PointLight { color: c, intensity: lm(i * 2.0), range: alcance, shadow_maps_enabled: sombras, ..default() });
                lm(i * 2.0)
            }
            Some("foco") => {
                self.cmd.entity(id).insert(SpotLight {
                    color: c, intensity: lm(i * 3.0), range: alcance, shadow_maps_enabled: sombras,
                    outer_angle: PI / 6.0, inner_angle: PI / 6.0 * 0.65, ..default()
                });
                lm(i * 3.0)
            }
            _ => {
                self.cmd.entity(id).insert(DirectionalLight { color: c, illuminance: i * LUX_POR_UNIDAD, shadow_maps_enabled: sombras, ..default() });
                return;
            }
        };
        if !self.rtx {
            return;
        }
        // Solari solo traza el sol y mallas que brillan: la bombilla es una esfera emisiva con el mismo flujo.
        // shortcut: el foco brilla en todas direcciones; añadir una pantalla opaca si se nota.
        let radiancia = lumenes / (4.0 * PI * PI * RADIO_BOMBILLA * RADIO_BOMBILLA);
        let forma = self.primitiva("bombilla", || Sphere::new(RADIO_BOMBILLA).mesh().ico(2).unwrap());
        let mat = self.materiales.add(StandardMaterial {
            base_color: Color::BLACK,
            emissive: LinearRgba::from(c) * radiancia,
            ..default()
        });
        self.pieza(id, forma, mat, Transform::IDENTITY);
    }

    fn primitiva(&mut self, clave: &str, crear: impl FnOnce() -> Mesh) -> Handle<Mesh> {
        if let Some(h) = self.cache_mallas.get(clave) {
            return h.clone();
        }
        // Solari necesita UV y tangentes en todas las mallas.
        let h = self.mallas.add(crear().with_generated_tangents().expect("las primitivas tienen UV y normales"));
        self.cache_mallas.insert(clave.to_string(), h.clone());
        h
    }

    fn material(&mut self, c: Color, rugosidad: f32, metalico: f32) -> Handle<StandardMaterial> {
        let clave = format!("{c:?}|{rugosidad}|{metalico}");
        if let Some(h) = self.cache_mat.get(&clave) {
            return h.clone();
        }
        let h = self.materiales.add(StandardMaterial { base_color: c, perceptual_roughness: rugosidad, metallic: metalico, ..default() });
        self.cache_mat.insert(clave, h.clone());
        h
    }

    fn pieza(&mut self, padre: Entity, forma: Handle<Mesh>, mat: Handle<StandardMaterial>, t: Transform) {
        let mut e = self.cmd.spawn((Mesh3d(forma.clone()), MeshMaterial3d(mat), t, ChildOf(padre)));
        if self.rtx {
            e.insert(RaytracingMesh3d(forma));
        }
    }
}

/// Al cargar un .glb, sus mallas entran en el trazado de rayos (con UV y tangentes, como pide Solari).
fn preparar_gltf(
    listo: On<WorldInstanceReady>,
    hijos: Query<&Children>,
    mallas_q: Query<&Mesh3d>,
    mut mallas: ResMut<Assets<Mesh>>,
    mut cmd: Commands,
) {
    for e in hijos.iter_descendants(listo.entity) {
        let Ok(Mesh3d(h)) = mallas_q.get(e) else { continue };
        let Some(mut malla) = mallas.get_mut(h) else { continue };
        if !malla.contains_attribute(Mesh::ATTRIBUTE_UV_0) {
            let n = malla.count_vertices();
            malla.insert_attribute(Mesh::ATTRIBUTE_UV_0, vec![[0.0f32, 0.0]; n]);
        }
        if !malla.contains_attribute(Mesh::ATTRIBUTE_TANGENT) && malla.generate_tangents().is_err() {
            let n = malla.count_vertices();
            malla.insert_attribute(Mesh::ATTRIBUTE_TANGENT, vec![[1.0f32, 0.0, 0.0, 1.0]; n]);
        }
        malla.remove_attribute(Mesh::ATTRIBUTE_UV_1);
        cmd.entity(e).insert(RaytracingMesh3d(h.clone()));
    }
}

/// Cubemapa de 64² con el degradado del editor: cielo arriba, horizonte desde el 62 % hacia abajo.
pub fn cubo_degradado(cielo: Color, horizonte: Color) -> Image {
    const N: usize = 64;
    let (a, b) = (cielo.to_srgba(), horizonte.to_srgba());
    let tono = |y: f32| {
        let t = ((1.0 - y) / 2.0 / 0.62).min(1.0);
        [a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t].map(|x| (x * 255.0).round() as u8)
    };
    let mut datos = Vec::with_capacity(N * N * 4 * 6);
    // Orden de caras: +X, -X, +Y, -Y, +Z, -Z. Solo importa la altura (y) de cada dirección.
    for cara in 0..6 {
        for v in 0..N {
            let y = match cara { 2 => 1.0, 3 => -1.0, _ => 1.0 - 2.0 * (v as f32 + 0.5) / N as f32 };
            let [r, g, b] = tono(y);
            for _ in 0..N {
                datos.extend_from_slice(&[r, g, b, 255]);
            }
        }
    }
    let mut img = Image::new(
        Extent3d { width: N as u32, height: N as u32, depth_or_array_layers: 6 },
        TextureDimension::D2,
        datos,
        TextureFormat::Rgba8UnormSrgb,
        RenderAssetUsages::RENDER_WORLD,
    );
    img.texture_view_descriptor = Some(TextureViewDescriptor { dimension: Some(TextureViewDimension::Cube), ..default() });
    img
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use serde_json::json;

    #[test]
    fn lee_escena_y_transformaciones() {
        let datos = json!({
            "formato": "falcon-escena", "tipo": "3D",
            "raiz": { "tipo": "Nodo3D", "nombre": "Escena", "props": {}, "hijos": [
                { "tipo": "Entorno", "nombre": "Entorno", "props": { "cielo": "#FF0000" }, "hijos": [], "eliminado": true },
                { "tipo": "Entorno", "nombre": "Bueno", "props": { "cielo": "#00FF00" }, "hijos": [] },
                { "tipo": "Malla3D", "nombre": "Caja", "props": { "posicion": [1, 2, 3], "rotacion": [0, 90, 0] }, "hijos": [] }
            ]}
        });
        let e = leer_escena(&datos, "nivel").unwrap();
        assert_eq!(e.raiz.hijos.len(), 3);
        assert_eq!(buscar_entorno(&e.raiz).unwrap().nombre, "Bueno");

        let t = transformacion(&e.raiz.hijos[2].props);
        assert_eq!(t.translation, Vec3::new(1.0, 2.0, 3.0));
        assert_eq!(t.scale, Vec3::ONE);
        // 90° en Y: el -Z local (hacia donde miran luces y cámaras) apunta a -X.
        assert!((t.rotation * Vec3::NEG_Z - Vec3::NEG_X).length() < 1e-5);

        assert!(leer_escena(&json!({ "tipo": "2D", "raiz": {} }), "x").is_err());
    }

    #[test]
    fn orden_yxz_como_three() {
        // three.js 'YXZ': R = Ry·Rx·Rz.
        let t = transformacion(&json!({ "rotacion": [30, 45, 60] }));
        let r = PI / 180.0;
        let esperado = Quat::from_rotation_y(45.0 * r) * Quat::from_rotation_x(30.0 * r) * Quat::from_rotation_z(60.0 * r);
        let v = Vec3::new(0.3, 0.5, 0.7);
        assert!((t.rotation * v - esperado * v).length() < 1e-5);
    }

    #[test]
    fn degradado_del_cielo() {
        let img = cubo_degradado(Srgba::hex("#000000").unwrap().into(), Srgba::hex("#FFFFFF").unwrap().into());
        let d = img.data.as_ref().unwrap();
        let cara = 64 * 64 * 4;
        assert_eq!(d.len(), cara * 6);
        assert_eq!(&d[2 * cara..2 * cara + 3], &[0, 0, 0]); // +Y: cielo
        assert_eq!(&d[3 * cara..3 * cara + 3], &[255, 255, 255]); // -Y: horizonte
    }
}
